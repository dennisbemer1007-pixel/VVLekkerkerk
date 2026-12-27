import { maskEmail, maskPhone } from './contactMask.js';
import {
  isMandatoryObligation,
  normalizeObligation,
  OBLIGATION_LABELS,
  parsePreferredSlots,
  parseUnavailableWeekdays,
} from './obligation.js';

/** Wat mag elke rol zien/doen in de app */
export const ROLE_ACCESS = {
  Vrijwilliger: {
    label: 'Vrijwilliger',
    can: ['inschrijven', 'ruilen'],
    description: 'Zelf inschrijven op open bardiensten en ruilen.',
  },
  Teamcoördinator: {
    label: 'Bardienstcoördinator',
    can: ['inschrijven', 'ruilen', 'teams'],
    description:
      'Zelfde als vrijwilliger, plus ouders van je team(s) op de teamdienst zetten. Ouders hebben geen account nodig.',
  },
  Barcommissie: {
    label: 'Barcommissie',
    can: ['dashboard', 'planning', 'wedstrijden', 'beheer', 'inschrijven'],
    description:
      'Clubplanning en beheer. Je kunt zelf ook ingedeeld worden (Mijn diensten). Ruilverzoeken zie je via het notificatiebelletje.',
  },
  Admin: {
    label: 'Admin',
    can: ['dashboard', 'planning', 'wedstrijden', 'beheer', 'inschrijven'],
    description:
      'Volledig beheer, inclusief uitnodigingen en PDF-planning. Je kunt zelf ook ingedeeld worden (Mijn diensten).',
  },
};

/** Rollen met beheer-rechten, inclusief legacy-aliassen tot migratie klaar is. */
export const ADMIN_ROLES = ['Barcommissie', 'Admin', 'Bestuur', 'Coördinator'];

export function canonicalAccessRole(role) {
  if (role === 'Coördinator') return 'Barcommissie';
  if (role === 'Bestuur') return 'Admin';
  if (ROLE_ACCESS[role]) return role;
  return 'Vrijwilliger';
}

export function isAdminRole(role) {
  const r = canonicalAccessRole(role);
  return r === 'Barcommissie' || r === 'Admin';
}

/** Alleen een Admin mag de rol Admin toekennen. */
export function canAssignRole(actorRole, targetRole) {
  if (!isAdminRole(actorRole)) return false;
  if (canonicalAccessRole(targetRole) === 'Admin') {
    return canonicalAccessRole(actorRole) === 'Admin';
  }
  return true;
}

/** Alleen een Admin mag een bestaand Admin-account beheren (rol, deactivatie, wachtwoord). */
export function canManageAdminTarget(actorRole, targetRole) {
  if (canonicalAccessRole(targetRole) === 'Admin') {
    return canonicalAccessRole(actorRole) === 'Admin';
  }
  return true;
}

export function accessForRole(role) {
  return ROLE_ACCESS[canonicalAccessRole(role)] ?? ROLE_ACCESS.Vrijwilliger;
}

export function canAccess(role, feature) {
  return accessForRole(role).can.includes(feature);
}

/**
 * Publieke weergave van een persoon.
 * E-mail en telefoon: Barcommissie voluit, Admin gemaskeerd, overige rollen niet.
 * Eigen gegevens (`includeContact: true`) blijven volledig.
 * Secrets (wachtwoord-hash, tokens) worden altijd weggelaten.
 */
export function publicPerson(person, options = {}) {
  if (!person) return null;
  const ownFullContact = options.includeContact === true;
  const includeContact = ownFullContact || (options.viewerRole && isAdminRole(options.viewerRole));
  const maskContact = includeContact && !ownFullContact && canonicalAccessRole(options.viewerRole) === 'Admin';

  const obligation = normalizeObligation(person.obligation);
  const team = person.team
    ? { id: person.team.id, name: person.team.name }
    : person.teamId
      ? { id: person.teamId, name: null }
      : null;

  const result = {
    id: person.id,
    personNumber: person.personNumber ?? null,
    name: person.name,
    role: canonicalAccessRole(person.role),
    active: person.active !== false,
    obligation,
    exempted: Boolean(person.exempted),
    exemptedUntil: person.exemptedUntil ? new Date(person.exemptedUntil).toISOString().slice(0, 10) : null,
    makeupDue: person.makeupDue ?? 0,
    teamId: person.teamId ?? null,
    team,
    guardianId: person.guardianId ?? null,
    guardianName: person.guardian?.name ?? null,
    mandatoryBar: isMandatoryObligation(obligation),
    obligationLabel: OBLIGATION_LABELS[obligation] ?? OBLIGATION_LABELS.NONE,
    unavailableWeekdays: parseUnavailableWeekdays(person.unavailableWeekdays),
    preferredSlots: parsePreferredSlots(person.preferredSlots),
    hasAccount: Boolean(person.passwordHash),
    invitePending: Boolean(person.inviteToken && !person.passwordHash),
    access: accessForRole(person.role),
    createdAt: person.createdAt ?? null,
  };

  if (canonicalAccessRole(options.viewerRole) === 'Admin') {
    const last = person.lastLoginAt ?? person.sessions?.[0]?.createdAt ?? null;
    result.lastLoginAt = last ? new Date(last).toISOString() : null;
  }

  if (person.photoUrl) result.photoUrl = person.photoUrl;

  if (includeContact) {
    result.email = maskContact && person.email ? maskEmail(person.email) : person.email ?? null;
    result.phone = maskContact && person.phone ? maskPhone(person.phone) : person.phone ?? null;
    // Barcommissie/admin mogen de uitnodigingslink altijd zien zolang het account open staat.
    if (person.inviteToken && !person.passwordHash) {
      result.inviteToken = person.inviteToken;
    }
  }

  return result;
}

/** Person in nested enrollment/planning responses: nooit contactgegevens */
export function publicPersonBrief(person) {
  if (!person) return null;
  const obligation = normalizeObligation(person.obligation);
  const team = person.team?.id
    ? { id: person.team.id, name: person.team.name || null }
    : person.teamId
      ? { id: person.teamId, name: null }
      : null;
  return {
    id: person.id,
    name: person.name,
    role: canonicalAccessRole(person.role),
    teamId: person.teamId ?? null,
    team,
    guardianId: person.guardianId ?? null,
    obligation,
    mandatoryBar: isMandatoryObligation(obligation),
    exempted: person.exempted === true,
    personNumber: person.personNumber ?? null,
    active: person.active !== false,
    photoUrl: person.photoUrl ?? null,
  };
}
