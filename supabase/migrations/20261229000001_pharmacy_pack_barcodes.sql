-- QA-649 / B-P01 part 2: medicine pack barcodes for the pharmacy stock.
--
-- Manager decision (Parnia, 24 Dec 2026): medicine packs are scanned as GS1 DataMatrix (product, batch,
-- expiry, serial) or EAN-13 (batch and expiry typed by hand). A pack carries only a product number (GTIN),
-- so the pharmacy says once which stock item it is; after that a scan finds the item.
--
--   * pharmacy_pack_barcodes: which stock item a product number belongs to, per pharmacy. An item can
--     have several (other brands and pack sizes). Pharmacy members and the super admin can read it;
--     nobody writes it directly;
--   * pharmacy_receive_scanned_stock(): receives a batch exactly like pharmacy_receive_stock (which does
--     all the checks) and remembers the product number. A number that belongs to another item is refused
--     unless p_move_barcode says to move it. New and moved numbers go to the audit log.
-- The serial number of a pack is not stored. Safe to run more than once; nothing is dropped.

CREATE OR REPLACE FUNCTION public.is_valid_gtin14(p_gtin text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path TO 'pg_catalog'
AS $$
  SELECT coalesce(
    p_gtin ~ '^[0-9]{14}$'
    AND p_gtin <> '00000000000000'
    AND (SELECT sum(substr(p_gtin, i, 1)::int * CASE WHEN i % 2 = 1 AND i < 14 THEN 3 ELSE 1 END) % 10 = 0
         FROM generate_series(1, 14) AS i),
    false);
$$;

CREATE TABLE IF NOT EXISTS public.pharmacy_pack_barcodes (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  gtin text NOT NULL CHECK (public.is_valid_gtin14(gtin)),
  inventory_item_id uuid NOT NULL REFERENCES public.pharmacy_inventory_items(id) ON DELETE CASCADE,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, gtin)
);

CREATE INDEX IF NOT EXISTS pharmacy_pack_barcodes_item_idx ON public.pharmacy_pack_barcodes (inventory_item_id);

ALTER TABLE public.pharmacy_pack_barcodes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pharmacy_pack_barcodes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.pharmacy_pack_barcodes TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'pharmacy_pack_barcodes'
                 AND policyname = 'pharmacy_pack_barcodes_ops_read') THEN
    CREATE POLICY pharmacy_pack_barcodes_ops_read ON public.pharmacy_pack_barcodes
      FOR SELECT TO authenticated
      USING (public.is_current_user_ops_org(organization_id, 'pharmacy'));
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.pharmacy_receive_scanned_stock(
  p_organization_id uuid,
  p_inventory_item_id uuid,
  p_generic_name text,
  p_brand_name text,
  p_strength text,
  p_dosage_form text,
  p_unit text,
  p_batch_number text,
  p_quantity integer,
  p_expiry_date date,
  p_unit_cost_aed numeric,
  p_supplier_name text,
  p_gtin text,
  p_move_barcode boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE
  v_batch_id uuid;
  v_item_id uuid;
  v_linked uuid;
BEGIN
  -- Checks that the caller is this pharmacy's staff, and every field. Everything below is undone with it.
  v_batch_id := public.pharmacy_receive_stock(
    p_organization_id, p_inventory_item_id, p_generic_name, p_brand_name, p_strength, p_dosage_form, p_unit,
    p_batch_number, p_quantity, p_expiry_date, p_unit_cost_aed, p_supplier_name
  );
  IF NOT public.is_valid_gtin14(p_gtin) THEN
    RAISE EXCEPTION 'The pack barcode is not valid.' USING ERRCODE = '22023';
  END IF;
  SELECT inventory_item_id INTO v_item_id FROM public.pharmacy_inventory_batches WHERE id = v_batch_id;

  INSERT INTO public.pharmacy_pack_barcodes (organization_id, gtin, inventory_item_id, updated_by)
  VALUES (p_organization_id, p_gtin, v_item_id, auth.uid())
  ON CONFLICT (organization_id, gtin) DO NOTHING;
  IF FOUND THEN
    INSERT INTO public.audit_logs (user_id, action, table_name, record_id, new_value)
    VALUES (auth.uid(), 'create', 'pharmacy_pack_barcodes', v_item_id, jsonb_build_object('gtin', p_gtin));
    RETURN v_batch_id;
  END IF;

  SELECT inventory_item_id INTO v_linked
  FROM public.pharmacy_pack_barcodes
  WHERE organization_id = p_organization_id AND gtin = p_gtin
  FOR UPDATE;
  IF v_linked IS DISTINCT FROM v_item_id THEN
    IF NOT coalesce(p_move_barcode, false) THEN
      RAISE EXCEPTION 'This pack barcode belongs to another stock item.' USING ERRCODE = '22023';
    END IF;
    UPDATE public.pharmacy_pack_barcodes
    SET inventory_item_id = v_item_id, updated_by = auth.uid(), updated_at = now()
    WHERE organization_id = p_organization_id AND gtin = p_gtin;
    INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
    VALUES (auth.uid(), 'update', 'pharmacy_pack_barcodes', v_item_id,
            jsonb_build_object('gtin', p_gtin, 'inventory_item_id', v_linked),
            jsonb_build_object('gtin', p_gtin, 'inventory_item_id', v_item_id));
  END IF;
  RETURN v_batch_id;
END;
$$;

REVOKE ALL ON FUNCTION public.pharmacy_receive_scanned_stock(uuid, uuid, text, text, text, text, text, text, integer, date, numeric, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pharmacy_receive_scanned_stock(uuid, uuid, text, text, text, text, text, text, integer, date, numeric, text, text, boolean) TO authenticated;
