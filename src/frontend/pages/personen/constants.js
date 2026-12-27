export const ROLES = ['Vrijwilliger', 'Teamcoördinator', 'Barcommissie', 'Admin'];
export const OBLIGATIONS = [
  { value: 'NONE', label: 'Geen (vrijwilliger)' },
  { value: 'FULL', label: 'Verplicht (min. 1× per planningperiode)' },
  { value: 'VR18', label: 'VR18+ (min. 1× per 2 planningen)' },
];
export const ACCOUNT_FILTERS = [
  { value: '', label: 'Alle' },
  { value: 'yes', label: 'Wel account' },
  { value: 'no', label: 'Geen account' },
];

export const emptyForm = {
  name: '',
  email: '',
  phone: '',
  role: 'Vrijwilliger',
  obligation: 'NONE',
  teamId: '',
  exempted: false,
  exemptedUntil: '',
  guardianId: '',
  active: true,
};
