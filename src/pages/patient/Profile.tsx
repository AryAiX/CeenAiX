import React, { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { FamilyTree } from '../../components/FamilyTree';
import { PatientAccountSecurityBody } from '../../components/AccountSecurityPanel';
import { ui } from '../../components/patient-ui/ui';
import {
  CalendarDays,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Droplet,
  Hash,
  Info,
  Loader2,
  Lock,
  Pencil,
  Phone,
  Plus,
  Save,
  Shield,
  Trash2,
  Upload,
  User,
  Users,
} from 'lucide-react';
import {
  resolvePatientDocumentUrl,
  softDeletePatientDocument,
  uploadPatientDocument,
  usePatientDocumentVault,
  usePatientInsurance,
  usePatientRecords,
  useUserProfile,
  type PatientVaultDocument,
} from '../../hooks';
import { useAuth } from '../../lib/auth-context';
import { FORM_FIELD_LIMITS } from '../../lib/form-field-limits';
import { dateTimeFormatWithNumerals, formatLocaleDigits, resolveLocale } from '../../lib/i18n-ui';
import { supabase } from '../../lib/supabase';

interface FamilyMember {
  id: string;
  name: string;
  relationship: string;
  dateOfBirth: string;
  emiratesId: string;
  profileImage?: string;
}

const EMIRATES_ID_FILE_NAMES = { emiratesFront: 'emirates-id-front', emiratesBack: 'emirates-id-back' } as const;
const ALLOWED_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_PHOTO_MB = { profile: 5, document: 10 } as const;
type PhotoUploadTarget = 'profile' | 'emiratesFront' | 'emiratesBack' | 'insurance';


/** ID card line icon (this lucide version has no IdCard). */
const IdCard = ({ className = '' }: { className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2" y="5" width="20" height="14" rx="2" />
    <circle cx="8" cy="11" r="2" />
    <path d="M5 16a3 3 0 0 1 6 0M14 10h5M14 14h3" />
  </svg>
);

type ProfileSectionId = 'personal' | 'emirates' | 'insurance' | 'family' | 'security';
type ActionVariant = 'phone' | 'desktop';

/** Patient redesign (2026-12): one header colour per Profile section (approved demo v29). */
const SECTION_GRADIENT: Record<ProfileSectionId, string> = {
  personal: 'from-blue-600 to-cyan-600',
  emirates: 'from-emerald-600 to-teal-600',
  insurance: 'from-[#1E3A5F] to-[#1D4ED8]',
  family: 'from-orange-600 to-amber-600',
  security: 'from-violet-600 to-fuchsia-600',
};

const CARD =
  'rounded-[20px] border border-[#E8EDF3] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.06),0_2px_8px_-4px_rgba(15,23,42,0.08)]';
const FIELD_WELL = 'flex items-center gap-3 rounded-xl bg-slate-50 px-3 py-2 ring-1 ring-inset ring-[#E8EDF3]';
const BLOOD_TYPES = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const FAMILY_FACES = ['from-orange-400 to-orange-700', 'from-amber-400 to-amber-600', 'from-rose-300 to-rose-600'];

/** Section header button: a glassy button on the desktop band, a white small button under the header on phones. */
const SectionAction = ({
  variant,
  onClick,
  disabled = false,
  icon,
  label,
  badge,
}: {
  variant: ActionVariant;
  onClick?: () => void;
  disabled?: boolean;
  icon: React.ReactNode;
  label: string;
  badge?: string;
}) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    className={
      variant === 'desktop'
        ? 'inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[14px] border border-white/35 bg-white/20 px-3.5 text-sm font-bold text-white transition hover:bg-white/30 disabled:cursor-not-allowed disabled:opacity-70'
        : `${ui.btnSmallSecondary} disabled:opacity-70`
    }
  >
    {icon}
    <span>{label}</span>
    {badge ? (
      <span
        className={`rounded-full px-2 py-0.5 text-[13px] font-bold ${
          variant === 'desktop' ? 'bg-white/25 text-white' : 'bg-orange-50 text-orange-700'
        }`}
      >
        {badge}
      </span>
    ) : null}
  </button>
);

/**
 * One Profile section. Phones: a slim coloured header that opens and closes the section (sections start closed and
 * stay open independently). Desktop: every section is open with the full header and its button.
 */
const ProfileSection = ({
  id,
  icon: Icon,
  title,
  subtitle,
  open,
  onToggle,
  action,
  children,
}: {
  id: ProfileSectionId;
  icon: typeof User;
  title: string;
  subtitle: string;
  open: boolean;
  onToggle: () => void;
  action?: (variant: ActionVariant) => React.ReactNode;
  children: React.ReactNode;
}) => (
  <section id={`profile-${id}`} className={`${CARD} scroll-mt-4 overflow-hidden`}>
    <h3 className="lg:hidden">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={`profile-${id}-body`}
        className={`grid w-full grid-cols-[32px_minmax(0,1fr)_26px] items-center gap-x-2.5 bg-gradient-to-r px-3 py-2 text-start text-white ${SECTION_GRADIENT[id]}`}
      >
        <span className="grid h-8 w-8 place-items-center rounded-[9px] bg-white/20">
          <Icon className="h-[18px] w-[18px]" />
        </span>
        <span className="min-w-0">
          <span className="block text-[17px] font-bold leading-tight tracking-[-0.01em]">{title}</span>
          <span className="mt-0.5 block truncate text-[13px] font-normal leading-tight text-white/85">{subtitle}</span>
        </span>
        <span className="grid h-[26px] w-[26px] place-items-center rounded-full bg-white/20">
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>
    </h3>
    <div
      className={`hidden grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-x-3 bg-gradient-to-r px-6 py-5 text-white lg:grid ${SECTION_GRADIENT[id]}`}
    >
      <span className="grid h-12 w-12 place-items-center rounded-[14px] bg-white/20">
        <Icon className="h-6 w-6" />
      </span>
      <div className="min-w-0">
        <h3 className="text-[17px] font-bold tracking-[-0.01em]">{title}</h3>
        <p className="mt-0.5 text-sm text-white/85">{subtitle}</p>
      </div>
      {action ? action('desktop') : null}
    </div>
    <div id={`profile-${id}-body`} className={`${open ? 'block' : 'hidden'} p-3 lg:block lg:p-4`}>
      {action ? <div className="-mt-1 mb-3 flex justify-end lg:hidden">{action('phone')}</div> : null}
      {children}
    </div>
  </section>
);

const FieldIcon = ({ tone, children }: { tone: 'personal' | 'insurance'; children: React.ReactNode }) => (
  <span
    className={`grid h-[38px] w-[38px] shrink-0 place-items-center rounded-[10px] bg-white ring-1 ring-inset ring-[#E8EDF3] ${
      tone === 'personal' ? 'text-blue-700' : 'text-[#1E3A8A]'
    }`}
  >
    {children}
  </span>
);

const FieldValue = ({ value, notSet, ltr = false }: { value: string; notSet: string; ltr?: boolean }) =>
  value ? (
    <span className="block break-words text-base font-bold text-slate-900" dir={ltr ? 'ltr' : undefined}>
      {value}
    </span>
  ) : (
    <span className="block text-base font-semibold text-slate-400">{notSet}</span>
  );

const TILE_TONE = {
  blood: { box: 'from-rose-50 to-red-50 border-red-100/60 hover:border-red-200', label: 'text-red-600' },
  dob: { box: 'from-blue-50 to-cyan-50 border-blue-100/60 hover:border-blue-200', label: 'text-blue-600' },
  emergency: { box: 'from-amber-50 to-orange-50 border-orange-100/60 hover:border-orange-200', label: 'text-orange-600' },
} as const;

/** Blood type, date of birth and emergency contact. Tapping one starts editing personal information. */
const SummaryTile = ({
  tone,
  label,
  value,
  sub,
  wide = false,
  showPencil,
  onClick,
}: {
  tone: keyof typeof TILE_TONE;
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  wide?: boolean;
  showPencil: boolean;
  onClick: () => void;
}) => (
  <button
    type="button"
    onClick={onClick}
    className={`rounded-xl border bg-gradient-to-br px-3 py-2 text-start lg:px-3.5 lg:py-[11px] transition ${TILE_TONE[tone].box} ${
      wide
        ? 'col-span-2 grid grid-cols-[auto_minmax(min-content,1fr)] items-center gap-x-3 lg:col-span-1'
        : 'lg:grid lg:grid-cols-[auto_minmax(min-content,1fr)] lg:items-center lg:gap-x-3'
    }`}
  >
    <small
      className={`mb-0.5 flex items-center text-[13px] font-semibold uppercase tracking-[0.03em] ${TILE_TONE[tone].label} ${
        wide ? 'mb-0' : 'lg:mb-0'
      }`}
    >
      {label}
      {showPencil ? <Pencil className="ms-1.5 h-3 w-3 shrink-0" aria-hidden="true" /> : null}
    </small>
    <span className={`min-w-0 ${wide ? 'text-end' : 'lg:text-end'}`}>
      <b className="block break-words text-sm font-semibold leading-[1.3] text-gray-900">{value}</b>
      {sub ? <span className="mt-px block text-[13px] text-gray-600">{sub}</span> : null}
    </span>
  </button>
);

const UPLOAD_TONE = {
  emirates: { border: 'border-[#7BB0AA]', from: '#34D399', to: '#047857', badge: 'from-emerald-600 to-teal-600' },
  emiratesLight: { border: 'border-[#7BB0AA]', from: '#6EE7B7', to: '#059669', badge: 'from-emerald-600 to-teal-600' },
  insurance: { border: 'border-[#93A9D6]', from: '#60A5FA', to: '#1E3A8A', badge: 'from-[#1E3A5F] to-[#1D4ED8]' },
} as const;

const CardIllustration = ({ from, to }: { from: string; to: string }) => {
  const gradientId = useId();
  return (
    <svg viewBox="0 0 86 56" className="h-14 w-[86px]" aria-hidden="true">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={from} />
          <stop offset="1" stopColor={to} />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="84" height="54" rx="8" fill={`url(#${gradientId})`} />
      <rect x="1" y="1" width="84" height="12" rx="8" fill="#fff" opacity=".18" />
      <rect x="8" y="20" width="18" height="22" rx="4" fill="#fff" opacity=".85" />
      <circle cx="17" cy="28" r="4" fill={to} opacity=".7" />
      <rect x="32" y="22" width="34" height="4" rx="2" fill="#fff" opacity=".85" />
      <rect x="32" y="30" width="26" height="4" rx="2" fill="#fff" opacity=".6" />
      <rect x="32" y="38" width="40" height="4" rx="2" fill="#fff" opacity=".4" />
    </svg>
  );
};

const UploadTile = ({
  tone,
  image,
  imageAlt,
  title,
  hint,
  disabled = false,
  onClick,
}: {
  tone: keyof typeof UPLOAD_TONE;
  image: string;
  imageAlt: string;
  title: string;
  hint: string;
  disabled?: boolean;
  onClick: () => void;
}) => {
  const style = UPLOAD_TONE[tone];
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`grid min-h-[158px] w-full content-center justify-items-center gap-0.5 rounded-[14px] border border-dashed bg-[#FAFBFC] p-2.5 text-center transition ${style.border} ${
        disabled ? 'cursor-not-allowed opacity-60' : 'hover:bg-white'
      }`}
    >
      {image ? (
        <img src={image} alt={imageAlt} className="mx-auto max-h-36 rounded-lg shadow-md" />
      ) : (
        <>
          <span className="relative mb-1.5">
            <CardIllustration from={style.from} to={style.to} />
            <span
              className={`absolute -bottom-1.5 -end-1.5 grid h-[26px] w-[26px] place-items-center rounded-full border-2 border-white bg-gradient-to-r text-white ${style.badge}`}
            >
              <Upload className="h-3.5 w-3.5" />
            </span>
          </span>
          <b className="text-sm font-bold text-slate-900">{title}</b>
          <span className="max-w-[220px] text-[13px] leading-[1.45] text-slate-500">{hint}</span>
        </>
      )}
    </button>
  );
};

export const Profile: React.FC = () => {
  const { t, i18n } = useTranslation();
  const formatDateOfBirth = (value: string) => {
    const date = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleDateString(
      resolveLocale(i18n.language),
      dateTimeFormatWithNumerals(i18n.language, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      })
    );
  };
  const relationshipLabel = (relationship: string) => {
    switch (relationship) {
      case 'Spouse':
        return t('patient.profile.relSpouse');
      case 'Child':
        return t('patient.profile.relChild');
      case 'Parent':
        return t('patient.profile.relParent');
      case 'Sibling':
        return t('patient.profile.relSibling');
      case 'Other':
        return t('patient.profile.relOther');
      default:
        return relationship;
    }
  };
  const { user } = useAuth();
  const { data: profile, refetch: refetchProfile } = useUserProfile();
  const { data: records } = usePatientRecords(user?.id);
  const { data: insurance } = usePatientInsurance(user?.id);
  const { data: vaultDocuments, refetch: refetchVault } = usePatientDocumentVault(user?.id);
  const [patientProfile, setPatientProfile] = useState<{
    blood_type: string | null;
    emergency_contact_name: string | null;
    emergency_contact_phone: string | null;
  } | null>(null);
  const [profileImage, setProfileImage] = useState<string>('');
  const [emiratesIdFront, setEmiratesIdFront] = useState<string>('');
  const [emiratesIdBack, setEmiratesIdBack] = useState<string>('');
  const [isEditingPersonal, setIsEditingPersonal] = useState(false);
  const [isEditingInsurance, setIsEditingInsurance] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savingPersonal, setSavingPersonal] = useState(false);
  const [savingInsurance, setSavingInsurance] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  const [personalInfo, setPersonalInfo] = useState({
    fullName: '',
    emiratesId: '',
    dateOfBirth: '',
    bloodType: '',
    allergies: '',
    chronicConditions: '',
    emergencyContactName: '',
    emergencyContactPhone: '',
  });

  const [insuranceInfo, setInsuranceInfo] = useState({
    provider: '',
    policyNumber: '',
    memberId: '',
    groupNumber: '',
    coverageType: '',
    validFrom: '',
    validUntil: '',
    cardImage: '',
  });
  const [insuranceCardPreview, setInsuranceCardPreview] = useState<string>('');

  const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>([]);
  const [showAddFamily, setShowAddFamily] = useState(false);
  const [newFamilyMember, setNewFamilyMember] = useState<Partial<FamilyMember>>({});
  const [confirmDeleteFamilyId, setConfirmDeleteFamilyId] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<{ target: PhotoUploadTarget; message: string } | null>(null);
  // Phone only: which sections are open (all start closed; desktop always shows every section).
  const [openSections, setOpenSections] = useState<ProfileSectionId[]>([]);

  useEffect(() => {
    if (!user?.id) return;
    let mounted = true;
    supabase
      .from('patient_profiles')
      .select('blood_type, emergency_contact_name, emergency_contact_phone')
      .eq('user_id', user.id)
      .maybeSingle()
      .then(({ data, error: fetchError }) => {
        if (!mounted) return;
        if (fetchError) {
          setSaveError(fetchError.message);
          return;
        }
        setPatientProfile(data);
      });
    return () => {
      mounted = false;
    };
  }, [user?.id]);

  useEffect(() => {
    const primaryInsurance = insurance?.primaryPlan ?? null;
    setProfileImage(profile?.avatar_url ?? '');
    setPersonalInfo((current) => ({
      ...current,
      fullName: profile?.full_name ?? '',
      emiratesId: profile?.emirates_id ?? '',
      dateOfBirth: profile?.date_of_birth ?? '',
      bloodType: patientProfile?.blood_type ?? '',
      allergies: (records?.allergies ?? [])
        .map((row) => (row.reaction ? `${row.allergen} (${row.reaction})` : row.allergen))
        .join(', '),
      chronicConditions: (records?.conditions ?? []).map((row) => row.condition_name).join(', '),
      emergencyContactName: patientProfile?.emergency_contact_name ?? '',
      emergencyContactPhone: patientProfile?.emergency_contact_phone ?? '',
    }));
    setInsuranceInfo((current) => ({
      ...current,
      provider: primaryInsurance?.providerCompany ?? '',
      policyNumber: primaryInsurance?.policyNumber ?? '',
      memberId: primaryInsurance?.memberId ?? '',
      // The canonical `patient_insurance` row has no `group_number` column;
      // the network type (e.g. "Premium Plus", "Network B") is the closest
      // human-meaningful identifier we surface alongside the policy number.
      groupNumber: primaryInsurance?.networkType ?? '',
      coverageType: primaryInsurance?.coverageType ?? '',
      validFrom: primaryInsurance?.validFrom ?? '',
      validUntil: primaryInsurance?.validUntil ?? '',
      cardImage: primaryInsurance?.cardPhotoUrl ?? '',
    }));
  }, [insurance?.primaryPlan, patientProfile, profile, records?.allergies, records?.conditions]);

  useEffect(() => {
    if (!saveSuccess) return;
    const timer = setTimeout(() => setSaveSuccess(null), 4000);
    return () => clearTimeout(timer);
  }, [saveSuccess]);

  const findEmiratesIdDocument = (side: keyof typeof EMIRATES_ID_FILE_NAMES): PatientVaultDocument | undefined =>
    (vaultDocuments ?? []).find((vaultDocument) =>
      vaultDocument.originalFileName.startsWith(`${EMIRATES_ID_FILE_NAMES[side]}.`)
    );

  const emiratesFrontPath = findEmiratesIdDocument('emiratesFront')?.storagePath ?? '';
  const emiratesBackPath = findEmiratesIdDocument('emiratesBack')?.storagePath ?? '';

  useEffect(() => {
    let active = true;

    const applyResolvedUrl = async (value: string, apply: (url: string) => void) => {
      if (!value) {
        if (active) apply('');
        return;
      }
      try {
        const url = await resolvePatientDocumentUrl(value);
        if (active) apply(url);
      } catch {
        if (active) apply('');
      }
    };

    void applyResolvedUrl(emiratesFrontPath, setEmiratesIdFront);
    void applyResolvedUrl(emiratesBackPath, setEmiratesIdBack);
    void applyResolvedUrl(insuranceInfo.cardImage, setInsuranceCardPreview);

    return () => {
      active = false;
    };
  }, [emiratesFrontPath, emiratesBackPath, insuranceInfo.cardImage]);

  const savePersonalInfo = async () => {
    if (!user?.id) return;
    setSaveError(null);
    setSavingPersonal(true);
    const { error: profileError } = await supabase
      .from('user_profiles')
      .update({
        full_name: personalInfo.fullName,
        emirates_id: personalInfo.emiratesId,
        date_of_birth: personalInfo.dateOfBirth || null,
        avatar_url: profileImage || null,
      })
      .eq('user_id', user.id);
    if (profileError) {
      setSaveError(profileError.message);
      setSavingPersonal(false);
      return;
    }
    const { error: patientError } = await supabase.from('patient_profiles').upsert(
      {
        user_id: user.id,
        blood_type: personalInfo.bloodType || null,
        emergency_contact_name: personalInfo.emergencyContactName || null,
        emergency_contact_phone: personalInfo.emergencyContactPhone || null,
      },
      { onConflict: 'user_id' }
    );
    if (patientError) {
      setSaveError(patientError.message);
      setSavingPersonal(false);
      return;
    }
    await refetchProfile();
    setPatientProfile({
      blood_type: personalInfo.bloodType || null,
      emergency_contact_name: personalInfo.emergencyContactName || null,
      emergency_contact_phone: personalInfo.emergencyContactPhone || null,
    });
    setIsEditingPersonal(false);
    setSaveSuccess(t('patient.profile.saveSuccessPersonal', { defaultValue: 'Personal information saved successfully!' }));
    setSavingPersonal(false);
  };

  const saveInsuranceInfo = async () => {
    if (!insurance?.primaryPlan) {
      setIsEditingInsurance(false);
      return;
    }
    setSaveError(null);
    setSavingInsurance(true);
    const { error: insuranceError } = await supabase
      .from('patient_insurance')
      .update({
        policy_number: insuranceInfo.policyNumber || null,
        member_id: insuranceInfo.memberId || null,
        card_photo_url: insuranceInfo.cardImage || null,
        valid_from: insuranceInfo.validFrom || null,
        valid_until: insuranceInfo.validUntil || null,
      })
      .eq('id', insurance.primaryPlan.id);
    if (insuranceError) {
      setSaveError(insuranceError.message);
      setSavingInsurance(false);
      return;
    }
    setIsEditingInsurance(false);
    setSaveSuccess(t('patient.profile.saveSuccessInsurance', { defaultValue: 'Insurance information saved successfully!' }));
    setSavingInsurance(false);
  };

  const handleImageUpload = (type: PhotoUploadTarget) => {
    if (!user?.id) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = ALLOWED_PHOTO_TYPES.join(',');
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;

      setPhotoError(null);
      if (!ALLOWED_PHOTO_TYPES.includes(file.type)) {
        setPhotoError({ target: type, message: t('patient.profile.uploadTypeError') });
        return;
      }
      const maxMb = type === 'profile' ? MAX_PHOTO_MB.profile : MAX_PHOTO_MB.document;
      if (file.size > maxMb * 1024 * 1024) {
        setPhotoError({
          target: type,
          message: t('patient.profile.uploadSizeError', { max: formatLocaleDigits(maxMb, i18n.language) }),
        });
        return;
      }

      const ext = file.name.split('.').pop() ?? 'jpg';
      const timestamp = Date.now();

      if (type === 'profile') {
        const path = `${user.id}/avatar_${timestamp}.${ext}`;
        const { error } = await supabase.storage
          .from('avatars')
          .upload(path, file, { upsert: true });
        if (error) {
          setPhotoError({ target: type, message: t('patient.profile.photoUpdateFailed') });
          return;
        }
        const { data: urlData } = supabase.storage
          .from('avatars')
          .getPublicUrl(path);
        const publicUrl = urlData.publicUrl;
        const { error: profileError } = await supabase
          .from('user_profiles')
          .update({ avatar_url: publicUrl })
          .eq('user_id', user.id);
        if (profileError) {
          setPhotoError({ target: type, message: t('patient.profile.photoUpdateFailed') });
          return;
        }
        setProfileImage(publicUrl);
      } else {
        const baseName = type === 'insurance' ? 'insurance-card' : EMIRATES_ID_FILE_NAMES[type];
        const namedFile = new File([file], `${baseName}.${ext.toLowerCase()}`, { type: file.type });
        const title =
          type === 'emiratesFront'
            ? t('patient.profile.emiratesFrontDocTitle')
            : type === 'emiratesBack'
              ? t('patient.profile.emiratesBackDocTitle')
              : t('patient.profile.insuranceCardDocTitle');
        try {
          const previous = type === 'insurance' ? undefined : findEmiratesIdDocument(type);
          const uploaded = await uploadPatientDocument({
            patientId: user.id,
            file: namedFile,
            title,
            category: type === 'insurance' ? 'insurance' : 'other',
            allowCareTeamAccess: false,
          });
          if (type === 'insurance') {
            setInsuranceInfo((prev) => ({ ...prev, cardImage: uploaded.storagePath }));
          } else {
            if (previous) {
              await softDeletePatientDocument(previous.id);
            }
            await refetchVault();
          }
        } catch {
          setPhotoError({ target: type, message: t('patient.profile.photoUpdateFailed') });
        }
      }
    };
    input.click();
  };

  const removeProfileImage = async () => {
    if (!user?.id || !profileImage) return;
    setPhotoError(null);
    const { error } = await supabase
      .from('user_profiles')
      .update({ avatar_url: null })
      .eq('user_id', user.id);
    if (error) {
      setPhotoError({ target: 'profile', message: t('patient.profile.photoUpdateFailed') });
      return;
    }
    const path = profileImage.split('/avatars/')[1];
    if (path) {
      await supabase.storage.from('avatars').remove([path]);
    }
    setProfileImage('');
  };

  const handleScanEmiratesId = () => {
    // True ID-card OCR is a Phase 2 capability; until then, route the
    // user through the standard image-upload picker so that the action
    // remains useful (capture / attach photo) rather than firing a
    // dead-end alert that blocks the page.
    handleImageUpload('emiratesFront');
  };

  const addFamilyMember = () => {
    if (!newFamilyMember.name || !newFamilyMember.relationship) return;
    setFamilyMembers((prev) => [
      ...prev,
      {
        id: Date.now().toString(),
        name: newFamilyMember.name ?? '',
        relationship: newFamilyMember.relationship ?? '',
        dateOfBirth: newFamilyMember.dateOfBirth || '',
        emiratesId: newFamilyMember.emiratesId || '',
        profileImage: newFamilyMember.profileImage,
      },
    ]);
    setNewFamilyMember({});
    setShowAddFamily(false);
  };

  const removeFamilyMember = (id: string) => {
    setFamilyMembers((prev) => prev.filter((member) => member.id !== id));
  };

  const photoErrorFor = (...targets: PhotoUploadTarget[]) =>
    photoError && targets.includes(photoError.target) ? (
      <p role="alert" className="my-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{photoError.message}</p>
    ) : null;

  const allergyTags = (records?.allergies ?? []).map((row) =>
    row.reaction ? `${row.allergen} (${row.reaction})` : row.allergen
  );
  const conditionTags = (records?.conditions ?? []).map((row) => row.condition_name);
  const notSet = t('patient.profile.notSet');

  const scrollToSection = (id: ProfileSectionId) => {
    window.requestAnimationFrame(() =>
      document.getElementById(`profile-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    );
  };

  /** The summary tiles and every personal field start editing, and on phones open the section. */
  const startEditPersonal = (scroll = false) => {
    setIsEditingPersonal(true);
    setOpenSections((current) => (current.includes('personal') ? current : [...current, 'personal']));
    if (scroll) scrollToSection('personal');
  };

  const toggleSection = (id: ProfileSectionId) =>
    setOpenSections((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));

  const personalAction = (variant: ActionVariant) => (
    <SectionAction
      variant={variant}
      disabled={savingPersonal}
      onClick={() => {
        if (isEditingPersonal) {
          void savePersonalInfo();
        } else {
          setIsEditingPersonal(true);
        }
      }}
      icon={
        isEditingPersonal ? (
          savingPersonal ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />
        ) : (
          <Pencil className="h-4 w-4" />
        )
      }
      label={
        isEditingPersonal
          ? savingPersonal
            ? t('patient.profile.saving', { defaultValue: 'Saving...' })
            : t('patient.profile.saveChanges')
          : t('patient.profile.editProfile')
      }
    />
  );

  const insuranceAction = (variant: ActionVariant) => (
    <SectionAction
      variant={variant}
      disabled={savingInsurance || !insurance?.primaryPlan}
      onClick={() => {
        if (isEditingInsurance) {
          void saveInsuranceInfo();
        } else {
          setIsEditingInsurance(true);
        }
      }}
      icon={
        isEditingInsurance ? (
          savingInsurance ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />
        ) : (
          <CreditCard className="h-4 w-4" />
        )
      }
      label={
        isEditingInsurance
          ? savingInsurance
            ? t('patient.profile.saving', { defaultValue: 'Saving...' })
            : t('patient.profile.saveChanges')
          : t('patient.profile.editInsurance')
      }
    />
  );

  const personalInput = 'mt-1 min-h-[40px] w-full rounded-[10px] border border-slate-300 bg-white px-3 text-base font-medium text-slate-900 outline-none focus:border-[#0A6A96] focus:ring-[3px] focus:ring-[#D3ECF7]';

  const personalField = (
    id: string,
    icon: React.ReactNode,
    label: string,
    display: string,
    input: React.ReactNode,
    ltr = false
  ) =>
    isEditingPersonal ? (
      <div className={FIELD_WELL}>
        <FieldIcon tone="personal">{icon}</FieldIcon>
        <div className="min-w-0 flex-1">
          <label htmlFor={id} className="block text-[13px] font-semibold text-slate-600">
            {label}
          </label>
          {input}
        </div>
      </div>
    ) : (
      <button
        type="button"
        onClick={() => startEditPersonal()}
        className={`${FIELD_WELL} w-full text-start transition hover:ring-blue-200`}
        aria-label={`${label}: ${display || notSet}. ${t('patient.profile.editProfile')}`}
      >
        <FieldIcon tone="personal">{icon}</FieldIcon>
        <span className="min-w-0 flex-1">
          <small className="block text-[13px] font-semibold text-slate-600">{label}</small>
          <FieldValue value={display} notSet={notSet} ltr={ltr} />
        </span>
        <Pencil className="h-[15px] w-[15px] shrink-0 text-blue-600" aria-hidden="true" />
      </button>
    );

  const insuranceEditing = isEditingInsurance && Boolean(insurance?.primaryPlan);
  const insuranceField = (
    id: string,
    icon: React.ReactNode,
    label: string,
    display: string,
    input: React.ReactNode | null
  ) => (
    <div className={FIELD_WELL}>
      <FieldIcon tone="insurance">{icon}</FieldIcon>
      <div className="min-w-0 flex-1">
        {insuranceEditing && input ? (
          <>
            <label htmlFor={id} className="block text-[13px] font-semibold text-slate-600">
              {label}
            </label>
            {input}
          </>
        ) : (
          <>
            <small className="block text-[13px] font-semibold text-slate-600">{label}</small>
            <FieldValue value={display} notSet={notSet} />
          </>
        )}
      </div>
      {input ? null : <Lock className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />}
    </div>
  );

  const healthTile = (label: string, tags: string[], tone: 'allergy' | 'condition') => (
    <div className="rounded-xl bg-slate-50 p-3 ring-1 ring-inset ring-[#E8EDF3]">
      <div className="mb-2 flex items-start justify-between gap-2">
        <small className="text-[13px] font-semibold text-slate-600">{label}</small>
        <Link
          to="/patient/records"
          className="inline-flex shrink-0 items-center gap-0.5 text-sm font-semibold text-blue-700 hover:underline"
        >
          {t('patient.profile.manageInMyHealth')}
          <ChevronRight className="h-3.5 w-3.5 rtl:rotate-180" />
        </Link>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {tags.length ? (
          tags.map((tag) => (
            <span
              key={tag}
              className={`rounded-lg px-3 py-[5px] text-sm font-semibold ${
                tone === 'allergy'
                  ? 'bg-gradient-to-b from-rose-50 to-rose-100 text-rose-700'
                  : 'bg-gradient-to-b from-amber-50 to-amber-100 text-amber-700'
              }`}
            >
              {tag}
            </span>
          ))
        ) : (
          <span className="rounded-lg bg-slate-100 px-3 py-[5px] text-sm font-semibold text-slate-500">
            {t('patient.profile.noneRecorded')}
          </span>
        )}
      </div>
    </div>
  );

  const hero = (
    <div className={`${CARD} grid grid-cols-[64px_minmax(0,1fr)] items-center gap-x-3.5 gap-y-3 px-3.5 py-3.5 lg:grid-cols-[84px_minmax(0,1fr)] lg:gap-4 lg:px-4 lg:py-[18px]`}>
      <div className="relative h-16 w-16 lg:h-[84px] lg:w-[84px]">
        <div className="grid h-full w-full place-items-center overflow-hidden rounded-full border-[3px] border-white bg-gradient-to-br from-blue-500 via-blue-400 to-cyan-400 shadow-[0_0_0_3px_#EFF6FF,0_10px_18px_-10px_rgba(15,23,42,0.25)]">
          {profileImage ? (
            <img src={profileImage} alt={t('patient.profile.altProfile')} className="h-full w-full object-cover" />
          ) : (
            <User className="h-8 w-8 text-white lg:h-11 lg:w-11" />
          )}
        </div>
        <button
          type="button"
          onClick={() => handleImageUpload('profile')}
          className="absolute -bottom-1 -end-1 grid h-[26px] w-[26px] place-items-center lg:-bottom-0.5 lg:-end-0.5 lg:h-[30px] lg:w-[30px] rounded-full bg-gradient-to-br from-blue-600 to-blue-700 text-white shadow-[0_0_0_3px_#fff] transition hover:brightness-110"
          aria-label={t('patient.profile.changePhoto', { defaultValue: 'Change profile photo' })}
        >
          <Camera className="h-3.5 w-3.5 lg:h-4 lg:w-4" />
        </button>
        {profileImage ? (
          <button
            type="button"
            onClick={() => void removeProfileImage()}
            className="absolute -end-1 -top-1 grid h-6 w-6 place-items-center rounded-full bg-red-500 text-white shadow-[0_0_0_3px_#fff] transition hover:bg-red-600"
            aria-label={t('patient.profile.removePhoto', { defaultValue: 'Remove profile photo' })}
          >
            <Trash2 className="h-3 w-3" />
          </button>
        ) : null}
      </div>
      <div className="min-w-0">
        <h2 className="break-words text-[17px] font-bold leading-tight tracking-[-0.01em] text-slate-900">
          {personalInfo.fullName || t('patient.profile.addYourName')}
        </h2>
        <p className="mt-1 text-[13px] font-medium text-gray-500">
          {t('patient.profile.idLine', {
            id: personalInfo.emiratesId?.trim() ? `⁦${personalInfo.emiratesId}⁩` : notSet,
          })}
        </p>
      </div>
      {photoError?.target === 'profile' ? <div className="col-span-2 -my-3">{photoErrorFor('profile')}</div> : null}
      <div className="col-span-2 grid grid-cols-2 gap-2 lg:mt-0.5 lg:grid-cols-1">
        <SummaryTile
          tone="blood"
          label={t('patient.profile.cardBloodType')}
          value={personalInfo.bloodType ? <span dir="ltr">{personalInfo.bloodType}</span> : notSet}
          showPencil={!isEditingPersonal}
          onClick={() => startEditPersonal(true)}
        />
        <SummaryTile
          tone="dob"
          label={t('patient.profile.cardDob')}
          value={personalInfo.dateOfBirth ? formatDateOfBirth(personalInfo.dateOfBirth) : notSet}
          showPencil={!isEditingPersonal}
          onClick={() => startEditPersonal(true)}
        />
        <SummaryTile
          tone="emergency"
          wide
          label={t('patient.profile.cardEmergency')}
          value={personalInfo.emergencyContactName || notSet}
          sub={
            personalInfo.emergencyContactPhone ? <span dir="ltr">{personalInfo.emergencyContactPhone}</span> : null
          }
          showPencil={!isEditingPersonal}
          onClick={() => startEditPersonal(true)}
        />
      </div>
    </div>
  );

  const sections: { id: ProfileSectionId; icon: typeof User; title: string }[] = [
    { id: 'personal', icon: User, title: t('patient.profile.personalTitle') },
    { id: 'emirates', icon: Camera, title: t('patient.profile.emiratesTitle') },
    { id: 'insurance', icon: Shield, title: t('patient.profile.insuranceTitle') },
    { id: 'family', icon: Users, title: t('patient.profile.familyTitle') },
    { id: 'security', icon: Lock, title: t('patientUi.profile.securityTitle', { defaultValue: 'Account security' }) },
  ];

  const jumpCard = (
    <nav className={`${CARD} hidden p-2 lg:block`} aria-label={t('patientUi.profile.onThisPage', { defaultValue: 'On this page' })}>
      <p className="mx-2.5 my-1.5 text-[13px] font-bold text-slate-500">
        {t('patientUi.profile.onThisPage', { defaultValue: 'On this page' })}
      </p>
      {sections.map(({ id, icon: Icon, title }) => (
        <button
          key={id}
          type="button"
          onClick={() => scrollToSection(id)}
          className="flex h-[46px] w-full items-center gap-2.5 rounded-xl px-2 text-start text-base font-bold text-slate-800 transition hover:bg-slate-50"
        >
          <span className={`grid h-[30px] w-[30px] shrink-0 place-items-center rounded-lg bg-gradient-to-r text-white ${SECTION_GRADIENT[id]}`}>
            <Icon className="h-4 w-4" />
          </span>
          {title}
        </button>
      ))}
    </nav>
  );

  return (
    <>
      <div className="mx-auto w-full max-w-6xl pb-6 lg:pb-24">
        <h1 className={ui.pageTitle}>{t('patient.profile.title')}</h1>
        <p className="mb-4 mt-1 text-sm leading-[1.45] text-slate-500 lg:mb-[18px] lg:text-[15px]">{t('patient.profile.subtitle')}</p>

        {saveError ? (
          <div role="alert" className="mb-3 rounded-[14px] border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {t('patient.profile.saveError', {
              defaultValue: 'We could not save your changes: {{message}}',
              message: saveError,
            })}
          </div>
        ) : null}

        <div className="lg:grid lg:grid-cols-[330px_minmax(0,1fr)] lg:items-start lg:gap-7">
          <div className="mb-2.5 space-y-3 lg:sticky lg:top-4 lg:mb-0">
            {hero}
            {jumpCard}
          </div>

          <div className="space-y-2 lg:space-y-3">
            <ProfileSection
              id="personal"
              icon={User}
              title={t('patient.profile.personalTitle')}
              subtitle={t('patient.profile.personalSub')}
              open={openSections.includes('personal')}
              onToggle={() => toggleSection('personal')}
              action={personalAction}
            >
              <div className="grid gap-2 sm:grid-cols-2">
                {personalField(
                  'profile-full-name',
                  <User className="h-[18px] w-[18px]" />,
                  t('patient.profile.fullName'),
                  personalInfo.fullName,
                  <input
                    id="profile-full-name"
                    type="text"
                    maxLength={FORM_FIELD_LIMITS.personName}
                    value={personalInfo.fullName}
                    onChange={(e) => setPersonalInfo({ ...personalInfo, fullName: e.target.value })}
                    className={personalInput}
                    placeholder={t('patient.profile.phFullName')}
                  />
                )}
                {personalField(
                  'profile-emirates-id',
                  <IdCard className="h-[18px] w-[18px]" />,
                  t('patient.profile.emiratesId'),
                  personalInfo.emiratesId,
                  <input
                    id="profile-emirates-id"
                    type="text"
                    maxLength={FORM_FIELD_LIMITS.emiratesId}
                    value={personalInfo.emiratesId}
                    onChange={(e) => setPersonalInfo({ ...personalInfo, emiratesId: e.target.value })}
                    className={`${personalInput} rtl:text-right`}
                    placeholder={t('patient.profile.phEmiratesId')}
                    dir="ltr"
                  />,
                  true
                )}
                {personalField(
                  'profile-dob',
                  <CalendarDays className="h-[18px] w-[18px]" />,
                  t('patient.profile.dob'),
                  personalInfo.dateOfBirth ? formatDateOfBirth(personalInfo.dateOfBirth) : '',
                  <input
                    id="profile-dob"
                    type="date"
                    value={personalInfo.dateOfBirth}
                    onChange={(e) => setPersonalInfo({ ...personalInfo, dateOfBirth: e.target.value })}
                    className={personalInput}
                  />
                )}
                {personalField(
                  'profile-blood-type',
                  <Droplet className="h-[18px] w-[18px]" />,
                  t('patient.profile.bloodType'),
                  personalInfo.bloodType,
                  <select
                    id="profile-blood-type"
                    value={personalInfo.bloodType}
                    onChange={(e) => setPersonalInfo({ ...personalInfo, bloodType: e.target.value })}
                    className={`${personalInput} rtl:text-right`}
                    dir="ltr"
                  >
                    <option value="">{t('patient.profile.selectBloodType')}</option>
                    {BLOOD_TYPES.map((bloodType) => (
                      <option key={bloodType} value={bloodType}>
                        {bloodType}
                      </option>
                    ))}
                  </select>,
                  true
                )}
                {healthTile(t('patient.profile.allergies'), allergyTags, 'allergy')}
                {healthTile(t('patient.profile.chronicConditions'), conditionTags, 'condition')}
                <p className="flex items-start gap-1.5 text-[13px] leading-[1.45] text-slate-500 sm:col-span-2">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {t('patient.profile.recordsManagedNote')}
                </p>
                {personalField(
                  'profile-emergency-name',
                  <Users className="h-[18px] w-[18px]" />,
                  t('patient.profile.emergencyName'),
                  personalInfo.emergencyContactName,
                  <input
                    id="profile-emergency-name"
                    type="text"
                    maxLength={FORM_FIELD_LIMITS.personName}
                    value={personalInfo.emergencyContactName}
                    onChange={(e) => setPersonalInfo({ ...personalInfo, emergencyContactName: e.target.value })}
                    className={personalInput}
                    placeholder={t('patient.profile.phEmergencyName')}
                  />
                )}
                {personalField(
                  'profile-emergency-phone',
                  <Phone className="h-[18px] w-[18px]" />,
                  t('patient.profile.emergencyPhone'),
                  personalInfo.emergencyContactPhone,
                  <input
                    id="profile-emergency-phone"
                    type="tel"
                    maxLength={FORM_FIELD_LIMITS.phone}
                    value={personalInfo.emergencyContactPhone}
                    onChange={(e) => setPersonalInfo({ ...personalInfo, emergencyContactPhone: e.target.value })}
                    className={`${personalInput} rtl:text-right`}
                    placeholder={t('patient.profile.phEmergencyPhone')}
                    dir="ltr"
                  />,
                  true
                )}
              </div>
            </ProfileSection>

            <ProfileSection
              id="emirates"
              icon={Camera}
              title={t('patient.profile.emiratesTitle')}
              subtitle={t('patient.profile.emiratesSub')}
              open={openSections.includes('emirates')}
              onToggle={() => toggleSection('emirates')}
              action={(variant) => (
                <SectionAction
                  variant={variant}
                  onClick={handleScanEmiratesId}
                  icon={<Camera className="h-4 w-4" />}
                  label={t('patient.profile.scanId')}
                />
              )}
            >
              {photoErrorFor('emiratesFront', 'emiratesBack')}
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div>
                  <p className="mb-1.5 text-[13px] font-bold text-slate-600">{t('patient.profile.frontSide')}</p>
                  <UploadTile
                    tone="emirates"
                    image={emiratesIdFront}
                    imageAlt={t('patient.profile.altEmiratesFront')}
                    title={t('patient.profile.clickUpload')}
                    hint={t('patient.profile.emiratesFrontHint')}
                    onClick={() => handleImageUpload('emiratesFront')}
                  />
                </div>
                <div>
                  <p className="mb-1.5 text-[13px] font-bold text-slate-600">{t('patient.profile.backSide')}</p>
                  <UploadTile
                    tone="emiratesLight"
                    image={emiratesIdBack}
                    imageAlt={t('patient.profile.altEmiratesBack')}
                    title={t('patient.profile.clickUpload')}
                    hint={t('patient.profile.emiratesBackHint')}
                    onClick={() => handleImageUpload('emiratesBack')}
                  />
                </div>
              </div>
            </ProfileSection>

            <ProfileSection
              id="insurance"
              icon={Shield}
              title={t('patient.profile.insuranceTitle')}
              subtitle={t('patientUi.profile.insuranceSub', { defaultValue: 'Optional. Add your insurance details.' })}
              open={openSections.includes('insurance')}
              onToggle={() => toggleSection('insurance')}
              action={insuranceAction}
            >
              {insurance?.primaryPlan ? (
                <div className="mb-3 flex items-start gap-2.5 rounded-[14px] bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800 ring-1 ring-inset ring-emerald-200">
                  <Check className="mt-0.5 h-[18px] w-[18px] shrink-0" />
                  <span>{t('patient.profile.planDetailsNote')}</span>
                </div>
              ) : (
                <div className="mb-3 flex items-start gap-2.5 rounded-[14px] bg-blue-50 px-3 py-2.5 text-sm text-[#1E3A8A] ring-1 ring-inset ring-blue-200">
                  <Info className="mt-0.5 h-[18px] w-[18px] shrink-0" />
                  <span>{t('patient.profile.noPlanLinked')}</span>
                </div>
              )}
              <div className="grid gap-2 sm:grid-cols-2">
                {insuranceField(
                  'profile-ins-provider',
                  <Shield className="h-[18px] w-[18px]" />,
                  t('patient.profile.insuranceProvider'),
                  insuranceInfo.provider,
                  null
                )}
                {insuranceField(
                  'profile-ins-policy',
                  <Hash className="h-[18px] w-[18px]" />,
                  t('patient.profile.policyNumber'),
                  insuranceInfo.policyNumber,
                  <input
                    id="profile-ins-policy"
                    type="text"
                    maxLength={FORM_FIELD_LIMITS.shortText}
                    value={insuranceInfo.policyNumber}
                    onChange={(e) => setInsuranceInfo({ ...insuranceInfo, policyNumber: e.target.value })}
                    className={personalInput}
                    placeholder={t('patient.profile.phPolicy')}
                  />
                )}
                {insuranceField(
                  'profile-ins-member',
                  <IdCard className="h-[18px] w-[18px]" />,
                  t('patient.profile.memberId'),
                  insuranceInfo.memberId,
                  <input
                    id="profile-ins-member"
                    type="text"
                    maxLength={FORM_FIELD_LIMITS.shortText}
                    value={insuranceInfo.memberId}
                    onChange={(e) => setInsuranceInfo({ ...insuranceInfo, memberId: e.target.value })}
                    className={personalInput}
                    placeholder={t('patient.profile.phMember')}
                  />
                )}
                {insuranceField(
                  'profile-ins-group',
                  <Users className="h-[18px] w-[18px]" />,
                  t('patient.profile.groupNumber'),
                  insuranceInfo.groupNumber,
                  null
                )}
                {insuranceField(
                  'profile-ins-coverage',
                  <CreditCard className="h-[18px] w-[18px]" />,
                  t('patient.profile.coverageType'),
                  insuranceInfo.coverageType,
                  null
                )}
                {insuranceField(
                  'profile-ins-valid',
                  <CalendarDays className="h-[18px] w-[18px]" />,
                  t('patient.profile.validUntil'),
                  insuranceInfo.validUntil ? formatDateOfBirth(insuranceInfo.validUntil) : '',
                  <input
                    id="profile-ins-valid"
                    type="date"
                    value={insuranceInfo.validUntil}
                    onChange={(e) => setInsuranceInfo({ ...insuranceInfo, validUntil: e.target.value })}
                    className={personalInput}
                  />
                )}
                <div className="sm:col-span-2">
                  <p className="mb-1.5 text-[13px] font-bold text-slate-600">{t('patient.profile.insuranceCardLabel')}</p>
                  {photoErrorFor('insurance')}
                  <UploadTile
                    tone="insurance"
                    image={insuranceCardPreview}
                    imageAlt={t('patient.profile.altInsuranceCard')}
                    title={t('patient.profile.clickUpload')}
                    hint={t('patient.profile.insuranceUploadHint')}
                    disabled={!isEditingInsurance}
                    onClick={() => isEditingInsurance && handleImageUpload('insurance')}
                  />
                </div>
              </div>
            </ProfileSection>

            <ProfileSection
              id="family"
              icon={Users}
              title={t('patient.profile.familyTitle')}
              subtitle={t('patient.profile.familySub')}
              open={openSections.includes('family')}
              onToggle={() => toggleSection('family')}
              action={(variant) => (
                <SectionAction
                  variant={variant}
                  disabled
                  icon={<Plus className="h-4 w-4" />}
                  label={t('patient.profile.addMember')}
                  badge={t('patient.profile.comingSoon')}
                />
              )}
            >
              {familyMembers.length === 0 ? (
                <div className="flex flex-col items-center px-2 pb-1.5 pt-2.5 text-center">
                  <div className="mb-1.5 flex items-center" aria-hidden="true">
                    {FAMILY_FACES.map((gradient, index) => (
                      <span
                        key={gradient}
                        className={`grid h-[52px] w-[52px] place-items-center rounded-full border-[3px] border-white bg-gradient-to-br text-white ${gradient} ${
                          index > 0 ? '-ms-3' : ''
                        }`}
                      >
                        <User className="h-[22px] w-[22px]" />
                      </span>
                    ))}
                    <span className="-ms-3 grid h-[52px] w-[52px] place-items-center rounded-full border-2 border-dashed border-orange-300 bg-white text-orange-700">
                      <Plus className="h-[22px] w-[22px]" />
                    </span>
                  </div>
                  <b className="mt-1.5 text-base font-bold text-slate-900">{t('patient.profile.familyComingSoonTitle')}</b>
                  <p className="mt-1 max-w-[340px] text-sm text-slate-500">{t('patient.profile.familyComingSoonBody')}</p>
                </div>
              ) : (
                <FamilyTree
                  members={familyMembers}
                  primaryUser={{
                    name: personalInfo.fullName || t('patient.profile.you'),
                    profileImage: profileImage,
                  }}
                />
              )}

                {familyMembers.length > 0 && (
                  <div className="mt-12 pt-8 border-t-2 border-gray-100">
                    <h4 className="font-bold text-gray-900 mb-6 text-[17px] flex items-center gap-2">
                      <Users className="w-5 h-5 text-orange-600" />
                      {t('patient.profile.familyListTitle')}
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      {familyMembers.map((member) => (
                        <div key={member.id} className="group border-2 border-gray-200 rounded-2xl p-5 hover:shadow-xl hover:border-orange-200 transition-all duration-300 bg-gradient-to-br from-white to-orange-50/30">
                          <div className="flex items-start justify-between">
                            <div className="flex items-center gap-4">
                              <div className="w-14 h-14 rounded-full bg-gradient-to-br from-orange-400 to-amber-400 flex items-center justify-center ring-4 ring-orange-100 group-hover:ring-orange-200 transition-all duration-300">
                                {member.profileImage ? (
                                  <img src={member.profileImage} alt={member.name} className="w-full h-full rounded-full object-cover" />
                                ) : (
                                  <User className="w-7 h-7 text-white" />
                                )}
                              </div>
                              <div>
                                <h4 className="font-bold text-gray-900 text-base">{member.name}</h4>
                                <p className="text-sm text-orange-600 font-medium">{relationshipLabel(member.relationship)}</p>
                                {member.dateOfBirth && (
                                  <p className="text-[13px] text-gray-500 mt-1">{member.dateOfBirth}</p>
                                )}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteFamilyId(member.id)}
                              className="p-2 text-red-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all duration-200"
                              aria-label={t('patient.profile.removeFamilyMember', { defaultValue: 'Remove family member' })}
                            >
                              <Trash2 className="w-5 h-5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {showAddFamily && (
                  <div className="mt-6 p-6 bg-gradient-to-br from-orange-50 to-amber-50 rounded-2xl border-2 border-orange-200">
                    <h4 className="font-bold text-gray-900 mb-5 text-[17px]">{t('patient.profile.addFamilyTitle')}</h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      <div>
                        <label className="block text-sm font-semibold text-gray-700 mb-2">{t('patient.profile.name')}</label>
                        <input
                          type="text"
                          value={newFamilyMember.name || ''}
                          maxLength={FORM_FIELD_LIMITS.personName}
                          onChange={(e) => setNewFamilyMember({ ...newFamilyMember, name: e.target.value })}
                          className="w-full px-4 py-3 border-2 border-orange-200 rounded-xl focus:ring-4 focus:ring-orange-500/20 focus:border-orange-500 transition-all duration-200 bg-white font-medium"
                          placeholder={t('patient.profile.phMemberName')}
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-semibold text-gray-700 mb-2">{t('patient.profile.relationship')}</label>
                        <select
                          value={newFamilyMember.relationship || ''}
                          onChange={(e) => setNewFamilyMember({ ...newFamilyMember, relationship: e.target.value })}
                          className="w-full px-4 py-3 border-2 border-orange-200 rounded-xl focus:ring-4 focus:ring-orange-500/20 focus:border-orange-500 transition-all duration-200 bg-white font-medium"
                        >
                          <option value="">{t('patient.profile.selectRelationship')}</option>
                          <option value="Spouse">{t('patient.profile.relSpouse')}</option>
                          <option value="Child">{t('patient.profile.relChild')}</option>
                          <option value="Parent">{t('patient.profile.relParent')}</option>
                          <option value="Sibling">{t('patient.profile.relSibling')}</option>
                          <option value="Other">{t('patient.profile.relOther')}</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-sm font-semibold text-gray-700 mb-2">{t('patient.profile.dob')}</label>
                        <input
                          type="date"
                          value={newFamilyMember.dateOfBirth || ''}
                          onChange={(e) => setNewFamilyMember({ ...newFamilyMember, dateOfBirth: e.target.value })}
                          className="w-full px-4 py-3 border-2 border-orange-200 rounded-xl focus:ring-4 focus:ring-orange-500/20 focus:border-orange-500 transition-all duration-200 bg-white font-medium"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-semibold text-gray-700 mb-2">{t('patient.profile.familyEmiratesId')}</label>
                        <input
                          type="text"
                          value={newFamilyMember.emiratesId || ''}
                          onChange={(e) => setNewFamilyMember({ ...newFamilyMember, emiratesId: e.target.value })}
                          className="w-full px-4 py-3 border-2 border-orange-200 rounded-xl focus:ring-4 focus:ring-orange-500/20 focus:border-orange-500 transition-all duration-200 bg-white font-medium rtl:text-right"
                          placeholder="784-XXXX-XXXXXXX-X"
                          dir="ltr"
                        />
                      </div>
                    </div>
                    <div className="mt-6 flex gap-3">
                      <button
                        type="button"
                        onClick={() => void addFamilyMember()}
                        className="px-6 py-3 bg-gradient-to-r from-orange-600 to-amber-600 text-white rounded-xl hover:shadow-xl hover:scale-105 transition-all duration-200 font-semibold"
                      >
                        {t('patient.profile.addMember')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowAddFamily(false);
                          setNewFamilyMember({});
                        }}
                        className="px-6 py-3 bg-white text-gray-700 border-2 border-gray-200 rounded-xl hover:bg-gray-50 transition-all duration-200 font-semibold"
                      >
                        {t('patient.profile.cancel')}
                      </button>
                    </div>
                  </div>
                )}
            </ProfileSection>

            <ProfileSection
              id="security"
              icon={Lock}
              title={t('patientUi.profile.securityTitle', { defaultValue: 'Account security' })}
              subtitle={t('accountSecurity.subtitle')}
              open={openSections.includes('security')}
              onToggle={() => toggleSection('security')}
            >
              <PatientAccountSecurityBody />
            </ProfileSection>
          </div>
        </div>
      </div>

      {saveSuccess ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(1.5rem+var(--safe-bottom))] z-50 flex justify-center px-4">
          <div
            role="status"
            className="flex items-center gap-2 rounded-[14px] bg-slate-900 px-4 py-3 text-sm font-semibold text-white shadow-[0_12px_28px_-12px_rgba(15,23,42,0.6)]"
          >
            <Check className="h-4 w-4 text-emerald-300" />
            {saveSuccess}
          </div>
        </div>
      ) : null}

      {/* QA-104: placed at the top level of the page, so an animated section can't trap the full-screen layer. */}
      {confirmDeleteFamilyId ? createPortal(
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 sheet-backdrop"
          onClick={() => setConfirmDeleteFamilyId(null)}
        >
          <div
            className="w-full max-w-sm overflow-hidden rounded-2xl bg-white shadow-2xl sheet-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-5">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-red-100">
                <Trash2 className="h-6 w-6 text-red-600" />
              </div>
              <h2 className="text-base font-semibold text-slate-900">
                {t('patient.profile.removeFamilyTitle', { defaultValue: 'Remove family member?' })}
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                <span className="font-semibold text-slate-700">
                  {familyMembers.find((m) => m.id === confirmDeleteFamilyId)?.name}
                </span>
                {' '}{t('patient.profile.removeFamilyConfirm', { defaultValue: 'will be removed from your family members. This cannot be undone.' })}
              </p>
            </div>
            <div className="flex gap-3 border-t border-slate-100 px-6 py-4">
              <button
                type="button"
                onClick={() => setConfirmDeleteFamilyId(null)}
                className="flex-1 rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                {t('patient.profile.cancel', { defaultValue: 'Cancel' })}
              </button>
              <button
                type="button"
                onClick={() => {
                  void removeFamilyMember(confirmDeleteFamilyId);
                  setConfirmDeleteFamilyId(null);
                }}
                className="flex-1 rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-700"
              >
                {t('patient.records.remove', { defaultValue: 'Remove' })}
              </button>
            </div>
          </div>
        </div>,
        document.body
      ) : null}
    </>
  );
};
