-- QA-624 / B-P07: pharmacy stock that is received, dispensed and corrected for real.
--
-- Manager decision (Parnia, 24 Dec 2026, Q8): stock goes down on dispensing, earliest expiry first;
-- never below zero, never from an expired batch. Manual corrections need a reason and are audited.
-- Abud, 24 Dec: the pharmacist picks the stock item when dispensing; without enough usable stock
-- the medicine can't be dispensed (it goes on hold as "Out of stock").
--
-- Before: only the super admin could add stock ("Receive Stock" only opened Messages, QA-268), and
-- marking a prescription dispensed did not touch stock at all.
--
-- This migration:
--   * pharmacy_receive_stock(): a pharmacy member receives a batch (number, quantity, expiry date
--     that has not passed, cost, supplier) for an existing stock item or a new medicine;
--   * pharmacy_correct_stock(): a pharmacy member sets a batch to the counted quantity, with a
--     reason; written to the audit log;
--   * pharmacy_dispense_task(): a pharmacy member dispenses one medicine of a prescription being
--     prepared from a stock item. It takes the quantity from usable batches, earliest expiry first,
--     skipping expired ones; with too little usable stock nothing changes (P0001, hint
--     insufficient_stock). The task becomes dispensed and remembers the stock item;
--   * pharmacy_stock_movements: every receipt, dispensing and correction, with who, when and why.
--     Pharmacy members and the super admin can read it; nobody can change or delete it;
--   * the dispensing guard now refuses "dispensed" set directly by the app (use the function), and
--     a batch can never hold less than zero.
-- Safe to run more than once.

ALTER TABLE public.pharmacy_inventory_batches ADD COLUMN IF NOT EXISTS supplier_name text;
ALTER TABLE public.pharmacy_dispensing_tasks
  ADD COLUMN IF NOT EXISTS dispensed_inventory_item_id uuid REFERENCES public.pharmacy_inventory_items(id);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pharmacy_inventory_batches_quantity_not_negative'
                 AND conrelid = 'public.pharmacy_inventory_batches'::regclass) THEN
    -- NOT VALID: checked for every new or changed batch; old rows are not re-checked.
    ALTER TABLE public.pharmacy_inventory_batches
      ADD CONSTRAINT pharmacy_inventory_batches_quantity_not_negative CHECK (quantity_on_hand >= 0) NOT VALID;
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.pharmacy_stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id),
  inventory_item_id uuid NOT NULL REFERENCES public.pharmacy_inventory_items(id),
  batch_id uuid NOT NULL REFERENCES public.pharmacy_inventory_batches(id),
  movement_type text NOT NULL CHECK (movement_type IN ('received', 'dispensed', 'correction')),
  quantity_change integer NOT NULL CHECK (quantity_change <> 0),
  quantity_after integer NOT NULL CHECK (quantity_after >= 0),
  reason text,
  dispensing_task_id uuid REFERENCES public.pharmacy_dispensing_tasks(id),
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pharmacy_stock_movements_org_created_idx ON public.pharmacy_stock_movements (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS pharmacy_stock_movements_batch_idx ON public.pharmacy_stock_movements (batch_id);

ALTER TABLE public.pharmacy_stock_movements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pharmacy_stock_movements FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.pharmacy_stock_movements TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'pharmacy_stock_movements'
                 AND policyname = 'pharmacy_stock_movements_ops_read') THEN
    CREATE POLICY pharmacy_stock_movements_ops_read ON public.pharmacy_stock_movements
      FOR SELECT TO authenticated
      USING (public.is_current_user_ops_org(organization_id, 'pharmacy'));
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.pharmacy_stock_movements_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'Stock history cannot be changed or deleted.' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_pharmacy_stock_movements_immutable ON public.pharmacy_stock_movements;
CREATE TRIGGER trg_pharmacy_stock_movements_immutable
  BEFORE UPDATE OR DELETE ON public.pharmacy_stock_movements
  FOR EACH ROW EXECUTE FUNCTION public.pharmacy_stock_movements_immutable();

-- The QA-255 guard, plus: the app can't set "dispensed" itself, and can't change the stock item.
CREATE OR REPLACE FUNCTION public.guard_pharmacy_dispensing_task_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public'
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.is_current_user_super_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.prescription_id IS DISTINCT FROM OLD.prescription_id
     OR NEW.prescription_item_id IS DISTINCT FROM OLD.prescription_item_id
     OR NEW.external_ref IS DISTINCT FROM OLD.external_ref
     OR NEW.patient_name IS DISTINCT FROM OLD.patient_name
     OR NEW.patient_user_id IS DISTINCT FROM OLD.patient_user_id
     OR NEW.prescriber_name IS DISTINCT FROM OLD.prescriber_name
     OR NEW.medication_name IS DISTINCT FROM OLD.medication_name
     OR NEW.quantity IS DISTINCT FROM OLD.quantity
     OR NEW.priority IS DISTINCT FROM OLD.priority
     OR NEW.received_at IS DISTINCT FROM OLD.received_at
     OR NEW.insurance_provider IS DISTINCT FROM OLD.insurance_provider
     OR NEW.copay_aed IS DISTINCT FROM OLD.copay_aed
     OR NEW.allergy_flag IS DISTINCT FROM OLD.allergy_flag
     OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.dispensed_inventory_item_id IS DISTINCT FROM OLD.dispensed_inventory_item_id
  THEN
    RAISE EXCEPTION 'Only the status and the hold reason of a prescription can be changed.'
      USING ERRCODE = '42501';
  END IF;

  -- QA-624: dispensing takes stock, so it goes through pharmacy_dispense_task().
  IF NEW.workflow_status = 'dispensed' AND OLD.workflow_status IS DISTINCT FROM 'dispensed' THEN
    RAISE EXCEPTION 'Dispense a medicine from stock with pharmacy_dispense_task.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.workflow_status IS DISTINCT FROM OLD.workflow_status
     AND NOT (
       (OLD.workflow_status = 'new' AND NEW.workflow_status IN ('in_progress', 'on_hold'))
       OR (OLD.workflow_status = 'in_progress' AND NEW.workflow_status IN ('dispensed', 'on_hold'))
       OR (OLD.workflow_status = 'on_hold' AND NEW.workflow_status = 'in_progress')
       OR (OLD.workflow_status = 'dispensed' AND NEW.workflow_status = 'picked_up')
     )
  THEN
    RAISE EXCEPTION 'A prescription cannot go from % to %.', OLD.workflow_status, NEW.workflow_status
      USING ERRCODE = '42501';
  END IF;

  IF NEW.workflow_status = 'on_hold' THEN
    IF NEW.hold_reason_code IS NULL OR NEW.hold_reason_code NOT IN (
      'out_of_stock',
      'insurance_issue',
      'allergy_concern',
      'doctor_clarification',
      'substitution_required',
      'incomplete_prescription',
      'patient_not_reachable',
      'other'
    ) THEN
      RAISE EXCEPTION 'Choose a reason for the hold.' USING ERRCODE = '22023';
    END IF;
    IF char_length(coalesce(NEW.hold_note, '')) > 1000 THEN
      RAISE EXCEPTION 'The hold note can be at most 1000 characters.' USING ERRCODE = '22023';
    END IF;
  ELSIF NEW.hold_reason_code IS NOT NULL OR NEW.hold_note IS NOT NULL THEN
    RAISE EXCEPTION 'Only a prescription on hold has a hold reason.' USING ERRCODE = '22023';
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.pharmacy_receive_stock(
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
  p_supplier_name text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_today date := (now() AT TIME ZONE 'Asia/Dubai')::date;
  v_item_id uuid := p_inventory_item_id;
  v_generic text := nullif(btrim(coalesce(p_generic_name, '')), '');
  v_batch_number text := nullif(btrim(coalesce(p_batch_number, '')), '');
  v_supplier text := nullif(btrim(coalesce(p_supplier_name, '')), '');
  v_batch_id uuid;
  v_existing_expiry date;
  v_after integer;
BEGIN
  IF v_uid IS NULL OR p_organization_id IS NULL OR NOT public.is_current_user_ops_org(p_organization_id, 'pharmacy') THEN
    RAISE EXCEPTION 'Only this pharmacy''s staff can receive its stock.' USING ERRCODE = '42501';
  END IF;

  IF v_batch_number IS NULL OR char_length(v_batch_number) > 64 THEN
    RAISE EXCEPTION 'Enter the batch number (at most 64 characters).' USING ERRCODE = '22023';
  END IF;
  IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 1000000 THEN
    RAISE EXCEPTION 'Enter a quantity from 1 to 1,000,000.' USING ERRCODE = '22023';
  END IF;
  IF p_expiry_date IS NULL OR p_expiry_date < v_today THEN
    RAISE EXCEPTION 'Expired stock can''t be received. Enter an expiry date that has not passed.' USING ERRCODE = '22023';
  END IF;
  IF p_unit_cost_aed IS NOT NULL AND (p_unit_cost_aed < 0 OR p_unit_cost_aed > 100000) THEN
    RAISE EXCEPTION 'Enter a unit cost from 0 to 100,000 AED.' USING ERRCODE = '22023';
  END IF;
  IF char_length(coalesce(v_supplier, '')) > 120 THEN
    RAISE EXCEPTION 'The supplier name can be at most 120 characters.' USING ERRCODE = '22023';
  END IF;

  IF v_item_id IS NOT NULL THEN
    PERFORM 1 FROM public.pharmacy_inventory_items WHERE id = v_item_id AND organization_id = p_organization_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Stock item not found.' USING ERRCODE = 'P0002';
    END IF;
  ELSE
    IF v_generic IS NULL OR char_length(v_generic) > 120
       OR char_length(coalesce(p_brand_name, '')) > 120 OR char_length(coalesce(p_strength, '')) > 40 THEN
      RAISE EXCEPTION 'Enter the medicine name (at most 120 characters).' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.pharmacy_inventory_items (organization_id, sku, generic_name, brand_name, strength, dosage_form, unit)
    VALUES (
      p_organization_id,
      upper(left(regexp_replace(v_generic, '[^A-Za-z0-9]', '', 'g'), 8)) || '-' || substr(md5(gen_random_uuid()::text), 1, 6),
      v_generic,
      btrim(coalesce(p_brand_name, '')),
      nullif(btrim(coalesce(p_strength, '')), ''),
      coalesce(nullif(btrim(coalesce(p_dosage_form, '')), ''), 'Tablets'),
      coalesce(nullif(btrim(coalesce(p_unit, '')), ''), 'tabs')
    )
    RETURNING id INTO v_item_id;
  END IF;

  SELECT id, expiry_date INTO v_batch_id, v_existing_expiry
  FROM public.pharmacy_inventory_batches
  WHERE inventory_item_id = v_item_id AND batch_number = v_batch_number
  FOR UPDATE;

  IF v_batch_id IS NOT NULL THEN
    IF v_existing_expiry IS DISTINCT FROM p_expiry_date THEN
      RAISE EXCEPTION 'This batch number is already in stock with another expiry date.' USING ERRCODE = '22023';
    END IF;
    UPDATE public.pharmacy_inventory_batches
    SET quantity_on_hand = quantity_on_hand + p_quantity,
        supplier_name = coalesce(v_supplier, supplier_name),
        updated_at = now()
    WHERE id = v_batch_id
    RETURNING quantity_on_hand INTO v_after;
  ELSE
    INSERT INTO public.pharmacy_inventory_batches (
      inventory_item_id, batch_number, quantity_on_hand, expiry_date, received_at, unit_cost_aed, supplier_name
    )
    VALUES (v_item_id, v_batch_number, p_quantity, p_expiry_date, now(), coalesce(p_unit_cost_aed, 0), v_supplier)
    RETURNING id, quantity_on_hand INTO v_batch_id, v_after;
  END IF;

  INSERT INTO public.pharmacy_stock_movements (
    organization_id, inventory_item_id, batch_id, movement_type, quantity_change, quantity_after, reason, created_by
  )
  VALUES (p_organization_id, v_item_id, v_batch_id, 'received', p_quantity, v_after, v_supplier, v_uid);

  RETURN v_batch_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.pharmacy_correct_stock(p_batch_id uuid, p_new_quantity integer, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_item_id uuid;
  v_org_id uuid;
  v_old integer;
BEGIN
  SELECT b.inventory_item_id, i.organization_id, b.quantity_on_hand
  INTO v_item_id, v_org_id, v_old
  FROM public.pharmacy_inventory_batches b
  JOIN public.pharmacy_inventory_items i ON i.id = b.inventory_item_id
  WHERE b.id = p_batch_id
  FOR UPDATE OF b;

  IF v_uid IS NULL OR v_org_id IS NULL OR NOT public.is_current_user_ops_org(v_org_id, 'pharmacy') THEN
    RAISE EXCEPTION 'Stock batch not found.' USING ERRCODE = 'P0002';
  END IF;
  IF p_new_quantity IS NULL OR p_new_quantity < 0 OR p_new_quantity > 1000000 THEN
    RAISE EXCEPTION 'Enter the counted quantity, from 0 to 1,000,000.' USING ERRCODE = '22023';
  END IF;
  IF v_reason IS NULL OR char_length(v_reason) < 5 OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'Enter the reason for the correction (5 to 500 characters).' USING ERRCODE = '22023';
  END IF;
  IF p_new_quantity = v_old THEN
    RAISE EXCEPTION 'The quantity is already %.', v_old USING ERRCODE = '22023';
  END IF;

  UPDATE public.pharmacy_inventory_batches
  SET quantity_on_hand = p_new_quantity, updated_at = now()
  WHERE id = p_batch_id;

  INSERT INTO public.pharmacy_stock_movements (
    organization_id, inventory_item_id, batch_id, movement_type, quantity_change, quantity_after, reason, created_by
  )
  VALUES (v_org_id, v_item_id, p_batch_id, 'correction', p_new_quantity - v_old, p_new_quantity, v_reason, v_uid);

  INSERT INTO public.audit_logs (user_id, action, table_name, record_id, old_value, new_value)
  VALUES (v_uid, 'update', 'pharmacy_inventory_batches', p_batch_id,
          jsonb_build_object('quantity_on_hand', v_old),
          jsonb_build_object('quantity_on_hand', p_new_quantity, 'reason', v_reason));
END;
$$;

CREATE OR REPLACE FUNCTION public.pharmacy_dispense_task(p_task_id uuid, p_inventory_item_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_today date := (now() AT TIME ZONE 'Asia/Dubai')::date;
  v_task public.pharmacy_dispensing_tasks%ROWTYPE;
  v_usable bigint;
  v_left integer;
  v_take integer;
  v_batch record;
BEGIN
  SELECT * INTO v_task FROM public.pharmacy_dispensing_tasks WHERE id = p_task_id FOR UPDATE;
  IF v_uid IS NULL OR NOT FOUND OR NOT public.is_current_user_ops_org(v_task.organization_id, 'pharmacy') THEN
    RAISE EXCEPTION 'Prescription not found.' USING ERRCODE = 'P0002';
  END IF;
  IF v_task.workflow_status <> 'in_progress' THEN
    RAISE EXCEPTION 'Only a medicine being prepared can be dispensed.' USING ERRCODE = '22023';
  END IF;
  IF v_task.quantity IS NULL OR v_task.quantity < 1 THEN
    RAISE EXCEPTION 'This medicine has no quantity to dispense.' USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM public.pharmacy_inventory_items WHERE id = p_inventory_item_id AND organization_id = v_task.organization_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stock item not found.' USING ERRCODE = 'P0002';
  END IF;

  -- Lock the usable batches, earliest expiry first (FOR UPDATE can't be used with an aggregate).
  PERFORM 1 FROM public.pharmacy_inventory_batches
  WHERE inventory_item_id = p_inventory_item_id AND quantity_on_hand > 0
    AND (expiry_date IS NULL OR expiry_date >= v_today)
  ORDER BY id
  FOR UPDATE;

  SELECT coalesce(sum(quantity_on_hand), 0) INTO v_usable
  FROM public.pharmacy_inventory_batches
  WHERE inventory_item_id = p_inventory_item_id AND quantity_on_hand > 0
    AND (expiry_date IS NULL OR expiry_date >= v_today);

  IF v_usable < v_task.quantity THEN
    RAISE EXCEPTION 'Not enough usable stock: % available, % needed.', v_usable, v_task.quantity
      USING ERRCODE = 'P0001', HINT = 'insufficient_stock';
  END IF;

  v_left := v_task.quantity;
  FOR v_batch IN
    SELECT id, quantity_on_hand
    FROM public.pharmacy_inventory_batches
    WHERE inventory_item_id = p_inventory_item_id AND quantity_on_hand > 0
      AND (expiry_date IS NULL OR expiry_date >= v_today)
    ORDER BY expiry_date NULLS LAST, received_at, id
  LOOP
    EXIT WHEN v_left = 0;
    v_take := least(v_left, v_batch.quantity_on_hand);
    UPDATE public.pharmacy_inventory_batches
    SET quantity_on_hand = quantity_on_hand - v_take, updated_at = now()
    WHERE id = v_batch.id;
    INSERT INTO public.pharmacy_stock_movements (
      organization_id, inventory_item_id, batch_id, movement_type, quantity_change, quantity_after,
      dispensing_task_id, created_by
    )
    VALUES (v_task.organization_id, p_inventory_item_id, v_batch.id, 'dispensed', -v_take,
            v_batch.quantity_on_hand - v_take, p_task_id, v_uid);
    v_left := v_left - v_take;
  END LOOP;

  UPDATE public.pharmacy_dispensing_tasks
  SET workflow_status = 'dispensed',
      dispensed_inventory_item_id = p_inventory_item_id,
      hold_reason_code = NULL,
      hold_note = NULL,
      updated_at = now()
  WHERE id = p_task_id;
END;
$$;

REVOKE ALL ON FUNCTION public.pharmacy_receive_stock(uuid, uuid, text, text, text, text, text, text, integer, date, numeric, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.pharmacy_correct_stock(uuid, integer, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.pharmacy_dispense_task(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.pharmacy_stock_movements_immutable() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pharmacy_receive_stock(uuid, uuid, text, text, text, text, text, text, integer, date, numeric, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pharmacy_correct_stock(uuid, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pharmacy_dispense_task(uuid, uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
