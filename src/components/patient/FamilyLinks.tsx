import { type FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarDays, Loader2, Trash2 } from 'lucide-react';
import { useQuery } from '../../hooks/use-query';
import { formatClinicDate, formatClinicTime } from '../../lib/clinic-booking-time';
import {
  answerFamilyRequest,
  FAMILY_RELATIONSHIPS,
  familyErrorReason,
  type FamilyOverview,
  type FamilyRelationship,
  type FamilyVisit,
  fetchFamilyOverview,
  fetchFamilyVisits,
  removeFamilyLink,
  requestFamilyLink,
} from '../../lib/family-links';
import { FORM_FIELD_LIMITS } from '../../lib/form-field-limits';
import { BottomSheet } from '../patient-ui/BottomSheet';
import { ui } from '../patient-ui/ui';

const F = 'patient.family';
const ROW = 'rounded-[14px] border border-slate-200 bg-white p-3.5';

/** Only the date, time and clinic (Parnia, 24 Dec 2026): never the specialty, the doctor or the reason. */
const FamilyVisits = ({ id }: { id: string }) => {
  const { t, i18n } = useTranslation();
  const [visits, setVisits] = useState<FamilyVisit[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let mounted = true;
    setFailed(false);
    fetchFamilyVisits(id)
      .then((rows) => mounted && setVisits(rows))
      .catch((error: unknown) => {
        console.error('[family] visits failed to load:', error);
        if (mounted) setFailed(true);
      });
    return () => {
      mounted = false;
    };
  }, [id, attempt]);

  if (failed) {
    return (
      <p role="alert" className="mt-3 text-sm text-[#B42318]">
        {t(`${F}.visitsFailed`)}{' '}
        <button type="button" onClick={() => setAttempt((value) => value + 1)} className="font-semibold underline">
          {t(`${F}.retry`)}
        </button>
      </p>
    );
  }
  if (!visits) return <Loader2 className="mt-3 h-5 w-5 animate-spin text-slate-400" aria-label={t(`${F}.loading`)} />;
  if (visits.length === 0) return <p className="mt-3 text-sm text-slate-500">{t(`${F}.noVisits`)}</p>;
  return (
    <ul className="mt-3 space-y-2 border-t border-slate-100 pt-3" data-testid="family-visits">
      {visits.map((visit, index) => (
        <li key={`${visit.at}-${index}`} className="text-sm text-slate-700">
          <span className="font-semibold text-slate-900">
            {formatClinicDate(visit.at, i18n.language)} · {formatClinicTime(visit.at, i18n.language)}
          </span>
          <span className="block text-slate-500">
            <bdi>
              {(i18n.language.startsWith('ar') ? visit.clinic_ar || visit.clinic : visit.clinic) || t(`${F}.noClinic`)}
            </bdi>
          </span>
        </li>
      ))}
    </ul>
  );
};

const AddFamilySheet = ({
  canLink,
  onClose,
  onSent,
}: {
  canLink: FamilyOverview['can_link'];
  onClose: () => void;
  onSent: () => void;
}) => {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [relationship, setRelationship] = useState<FamilyRelationship | ''>('');
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!email.trim() || !relationship || sending) return;
    setSending(true);
    setProblem(null);
    try {
      await requestFamilyLink(email.trim(), relationship);
      onSent();
    } catch (error) {
      console.error('[family] request failed:', error);
      setProblem(familyErrorReason(error));
      setSending(false);
    }
  };

  if (canLink !== 'ok') {
    return (
      <BottomSheet title={t(`${F}.addTitle`)} onClose={onClose}>
        <p className="pb-5 text-sm text-slate-700">{t(`${F}.reason.${canLink}`)}</p>
      </BottomSheet>
    );
  }
  return (
    <BottomSheet
      title={t(`${F}.addTitle`)}
      onClose={onClose}
      footer={
        <button type="submit" form="family-add" disabled={!email.trim() || !relationship || sending} className={`${ui.btnPrimary} w-full`}>
          {t(sending ? `${F}.sending` : `${F}.send`)}
        </button>
      }
    >
      <form id="family-add" noValidate onSubmit={(event) => void send(event)} className="space-y-4 pb-4">
        <label className="block">
          <span className={ui.fieldLabel}>{t(`${F}.email`)}</span>
          <input
            type="email"
            dir="ltr"
            autoComplete="off"
            value={email}
            maxLength={FORM_FIELD_LIMITS.email}
            onChange={(event) => setEmail(event.target.value)}
            className={`${ui.input} mt-1.5 rtl:text-right`}
          />
          <span className="mt-1 block text-[13px] text-slate-500">{t(`${F}.emailHint`)}</span>
        </label>
        <label className="block">
          <span className={ui.fieldLabel}>{t(`${F}.theyAre`)}</span>
          <select
            value={relationship}
            onChange={(event) => setRelationship(event.target.value as FamilyRelationship | '')}
            className={`${ui.select} mt-1.5`}
          >
            <option value="">{t(`${F}.choose`)}</option>
            {FAMILY_RELATIONSHIPS.map((value) => (
              <option key={value} value={value}>
                {t(`${F}.relationship.${value}`)}
              </option>
            ))}
          </select>
        </label>
        <p className="rounded-[14px] bg-slate-50 p-3 text-sm text-slate-700">{t(`${F}.sendAgreement`)}</p>
        {problem ? (
          <p role="alert" className="text-sm font-semibold text-[#B42318]">
            {t(`${F}.reason.${problem}`)}
          </p>
        ) : null}
      </form>
    </BottomSheet>
  );
};

/**
 * QA-646 (Q11, B-M02): two adult patients link their accounts as family. Both agree, either one can
 * end it at once, and each sees only the date, time and clinic of the other's upcoming visits.
 */
export const FamilyLinks = ({ adding, onCloseAdd }: { adding: boolean; onCloseAdd: () => void }) => {
  const { t, i18n } = useTranslation();
  const { data, error, loading, refetch } = useQuery(fetchFamilyOverview, []);
  const [openId, setOpenId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);

  useEffect(() => {
    if (error) console.error('[family] overview failed to load:', error);
  }, [error]);

  const act = async (work: () => Promise<void>, done: string) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await work();
      setMessage({ text: t(`${F}.${done}`), bad: false });
    } catch (failure) {
      console.error('[family] change failed:', failure);
      setMessage({ text: t(`${F}.reason.${familyErrorReason(failure)}`), bad: true });
    }
    setRemoving(null);
    await refetch();
    setBusy(false);
  };

  // A failed refresh never leaves an old list on the page: it could show a link that has ended.
  if (!data || error) {
    if (loading) return <Loader2 className="h-5 w-5 animate-spin text-slate-400" aria-label={t(`${F}.loading`)} />;
    return (
      <p role="alert" className="text-sm text-[#B42318]">
        {t(`${F}.loadFailed`)}{' '}
        <button type="button" onClick={() => void refetch()} className="font-semibold underline">
          {t(`${F}.retry`)}
        </button>
      </p>
    );
  }

  const relation = (value: FamilyRelationship) => t(`${F}.relationship.${value}`);
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">{t(`${F}.intro`)}</p>
      {message ? (
        <p
          role={message.bad ? 'alert' : 'status'}
          className={`rounded-[14px] px-3 py-2.5 text-sm ${message.bad ? 'bg-red-50 text-[#B42318]' : 'bg-emerald-50 text-emerald-800'}`}
        >
          {message.text}
        </p>
      ) : null}

      {data.incoming.length > 0 ? (
        <section aria-label={t(`${F}.incomingTitle`)} className="space-y-2.5">
          <h4 className="text-base font-bold text-slate-900">{t(`${F}.incomingTitle`)}</h4>
          {data.incoming.map((request) => (
            <div key={request.id} className="rounded-[14px] border border-amber-300 bg-amber-50/50 p-3.5">
              <span className="block font-bold text-slate-900"><bdi>{request.name}</bdi></span>
              <span className="block break-all text-[13px] text-slate-500"><bdi>{request.email}</bdi></span>
              <p className="mt-1 text-sm text-slate-600">
                {t(`${F}.theyAre`)}: {relation(request.relationship)}
              </p>
              <p className="mt-2 text-sm text-slate-700">{t(`${F}.acceptAgreement`)}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act(() => answerFamilyRequest(request.id, true), 'accepted')}
                  className={ui.btnSmallPrimary}
                >
                  {t(`${F}.accept`)}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act(() => answerFamilyRequest(request.id, false), 'declined')}
                  className={ui.btnSmallSecondary}
                >
                  {t(`${F}.decline`)}
                </button>
              </div>
            </div>
          ))}
        </section>
      ) : null}

      {data.members.length > 0 ? (
        <ul aria-label={t(`${F}.membersTitle`)} className="space-y-2.5">
          {data.members.map((member) => (
            <li key={member.id} className={ROW}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 basis-40">
                  <span className="block font-bold text-slate-900"><bdi>{member.name}</bdi></span>
                  <span className="block text-[13px] text-slate-500">{relation(member.relationship)}</span>
                </span>
                <button
                  type="button"
                  aria-expanded={openId === member.id}
                  onClick={() => setOpenId(openId === member.id ? null : member.id)}
                  className={ui.btnSmallSecondary}
                >
                  <CalendarDays className="h-4 w-4" aria-hidden />
                  {t(openId === member.id ? `${F}.hideVisits` : `${F}.showVisits`)}
                </button>
                <button type="button" onClick={() => setRemoving(member)} className={ui.btnSmallDanger}>
                  <Trash2 className="h-4 w-4" aria-hidden />
                  {t(`${F}.remove`)}
                </button>
              </div>
              {openId === member.id ? <FamilyVisits id={member.id} /> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm font-semibold text-slate-900">{t(`${F}.none`)}</p>
      )}

      {data.sent.length > 0 ? (
        <section aria-label={t(`${F}.sentTitle`)} className="space-y-2.5">
          <h4 className="text-base font-bold text-slate-900">{t(`${F}.sentTitle`)}</h4>
          {data.sent.map((request) => (
            <div key={request.id} className={`${ROW} flex flex-wrap items-center gap-2`}>
              <span className="min-w-0 flex-1 basis-40">
                <span className="block break-all text-sm font-semibold text-slate-900"><bdi>{request.email}</bdi></span>
                <span className="block text-[13px] text-slate-500">{relation(request.relationship)}</span>
                <span className="block text-[13px] text-slate-500">
                  {t(`${F}.waitingUntil`, { date: formatClinicDate(request.expires_at, i18n.language) })}
                </span>
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void act(() => removeFamilyLink(request.id), 'cancelled')}
                className={ui.btnSmallSecondary}
              >
                {t(`${F}.cancelRequest`)}
              </button>
            </div>
          ))}
        </section>
      ) : null}

      {adding ? (
        <AddFamilySheet
          canLink={data.can_link}
          onClose={onCloseAdd}
          onSent={() => {
            onCloseAdd();
            setMessage({ text: t(`${F}.sent`), bad: false });
            void refetch();
          }}
        />
      ) : null}
      {removing ? (
        <BottomSheet
          title={t(`${F}.removeTitle`)}
          onClose={() => setRemoving(null)}
          footer={
            <div className="flex gap-3">
              <button type="button" onClick={() => setRemoving(null)} className={`${ui.btnSecondary} flex-1`}>
                {t(`${F}.keep`)}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setOpenId(null);
                  void act(() => removeFamilyLink(removing.id), 'removed');
                }}
                className={`${ui.btnDangerSolid} flex-1`}
              >
                {t(`${F}.remove`)}
              </button>
            </div>
          }
        >
          <p className="pb-4 text-sm text-slate-700">
            <bdi className="font-semibold">{removing.name}</bdi>
            <span className="mt-1 block">{t(`${F}.removeBody`)}</span>
          </p>
        </BottomSheet>
      ) : null}
    </div>
  );
};
