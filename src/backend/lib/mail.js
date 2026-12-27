import nodemailer from 'nodemailer';
import prisma from './prisma.js';
import { maskEmail } from './contactMask.js';
import { canonicalAccessRole } from './roles.js';
import { sealSecret, unsealSecret } from './secrets.js';
import { resolvePublicAppUrl } from './appUrl.js';
import {
  customMailTemplates,
  dienstLabel,
  formatDutyDate,
  renderMail,
  resolveMailTemplates,
  serializeMailTemplates,
} from './mailTemplates.js';
import {
  ctaLabelForTemplateKey,
  logoAttachment,
  MAIL_BRAND,
  escapeHtml,
  wrapBrandedEmail,
} from './mailLayout.js';

const DEFAULT_ID = 1;

export async function getMailSettings() {
  let settings = await prisma.mailSettings.findUnique({ where: { id: DEFAULT_ID } });
  if (!settings) {
    settings = await prisma.mailSettings.create({
      data: { id: DEFAULT_ID },
    });
  }
  return settings;
}

/** Settings met ontsleuteld SMTP-wachtwoord (alleen server-side gebruiken). */
export async function getMailSettingsForTransport() {
  const settings = await getMailSettings();
  return {
    ...settings,
    password: unsealSecret(settings.password || ''),
  };
}

export function publicMailSettings(settings) {
  return {
    enabled: settings.enabled,
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    user: settings.user,
    fromEmail: settings.fromEmail,
    fromName: settings.fromName,
    passwordSet: Boolean(settings.password),
    isReady: isMailReady(settings),
    templates: {
      ...resolveMailTemplates(settings.templates),
      custom: customMailTemplates(settings.templates),
    },
  };
}

/**
 * Gmail levert vaak niet af als afzender en SMTP-gebruikersnaam uit elkaar lopen.
 * Bij een eigen mailserver mag de gebruikersnaam anders zijn dan het afzenderadres.
 */
export function mailFromMustMatchUser(settings) {
  const host = String(settings?.host || '').trim().toLowerCase();
  const gmail = host === 'smtp.gmail.com' || host.endsWith('.gmail.com') || host.includes('googlemail.com');
  if (!gmail) return '';
  const fromNorm = String(settings?.fromEmail || '').trim().toLowerCase();
  const userNorm = String(settings?.user || '').trim().toLowerCase();
  if (fromNorm && userNorm && fromNorm !== userNorm) {
    return `afzender (${settings.fromEmail}) moet hetzelfde zijn als gebruikersnaam (${settings.user}). Bij Gmail anders komt de mail vaak niet aan.`;
  }
  return '';
}

/** Verbindingstest in dezelfde huisstijl als de andere mails. */
export function connectionTestMail() {
  let link = '';
  try {
    link = resolvePublicAppUrl();
  } catch {
    link = '';
  }
  const text = link
    ? `Dit is een testmail van de VVL Planning App.\n\nDe mailserver is correct aangesloten.\n\n${link}`
    : 'Dit is een testmail van de VVL Planning App.\n\nDe mailserver is correct aangesloten.';
  return wrapBrandedEmail({
    text,
    ctaLabel: link ? 'Open de app' : '',
    ctaUrl: link,
  });
}

/** Nederlandse uitleg bij een SMTP-fout, zonder Gmail-advies op een andere server. */
export function friendlySmtpError(raw, host) {
  const message = String(raw || '').trim();
  if (/Invalid login|Username and Password not accepted|EAUTH/i.test(message)) {
    return 'De mailserver weigert de login. Controleer gebruikersnaam en wachtwoord. Bij Gmail gebruik je een app-wachtwoord, niet je normale wachtwoord.';
  }
  if (/CERTIFICATE|TLS|SSL|ECONNECTION|ECONNREFUSED|ETIMEDOUT|ENOTFOUND/i.test(message)) {
    const where = String(host || '').trim();
    if (!where || where.includes('gmail')) {
      return 'Geen verbinding met smtp.gmail.com. Controleer host smtp.gmail.com, poort 587, en laat “Beveiligde verbinding” uit.';
    }
    return `Geen verbinding met ${where}. Controleer host en poort.`;
  }
  return message;
}

export function isMailReady(settings) {
  return Boolean(settings?.enabled && isSmtpConfigured(settings));
}

/** SMTP-gegevens staan, ongeacht het vinkje “E-mail versturen”. */
export function isSmtpConfigured(settings) {
  return Boolean(
    settings?.host?.trim() &&
      settings.port &&
      settings.fromEmail?.trim() &&
      settings.user?.trim() &&
      settings.password,
  );
}

/** Nederlandse uitleg voor UI / API bij mislukte verzending. */
export function friendlyMailReason(reason) {
  const raw = String(reason || '').trim();
  if (!raw || raw === 'not_configured') {
    return 'Mailserver staat uit of is niet volledig ingesteld. Zet in Beheer → E-mail “E-mail versturen” aan, vul host, gebruikersnaam, app-wachtwoord en afzender in, en sla op.';
  }
  if (raw === 'no_email') return 'Geen e-mailadres';
  return raw;
}

/**
 * Verwerkt het resultaat van sendMail: zachte fouten ({ sent: false }) tellen als mislukt,
 * niet als succes. Exporteerbaar voor unit tests.
 */
export function interpretSendMailResult(result) {
  if (result?.sent) {
    return { sent: true, messageId: result.messageId || null };
  }
  return {
    sent: false,
    reason: friendlyMailReason(result?.reason),
  };
}

function sanitizeFromName(name) {
  return String(name || 'V.V. Lekkerkerk')
    .replace(/[\r\n"]/g, '')
    .trim()
    .slice(0, 80) || 'V.V. Lekkerkerk';
}

export async function saveMailSettings(input) {
  const data = {
    enabled: Boolean(input.enabled),
    host: (input.host ?? '').trim(),
    port: Number(input.port) || 587,
    secure: Boolean(input.secure),
    user: (input.user ?? '').trim(),
    fromEmail: (input.fromEmail ?? '').trim(),
    fromName: sanitizeFromName(input.fromName ?? 'V.V. Lekkerkerk'),
  };

  // Leeg wachtwoordveld = bestaand wachtwoord behouden
  if (input.password !== undefined && String(input.password).length > 0) {
    data.password = sealSecret(String(input.password).replace(/\s+/g, ''));
  }
  if (input.templates !== undefined) {
    data.templates = serializeMailTemplates(input.templates);
  }

  return prisma.mailSettings.upsert({
    where: { id: DEFAULT_ID },
    create: { id: DEFAULT_ID, ...data, password: data.password ?? '' },
    update: data,
  });
}

function buildTransport(settings) {
  const port = Number(settings.port) || 587;
  let secure = Boolean(settings.secure);
  if (port === 587) {
    secure = false;
  } else if (port === 465) {
    secure = true;
  }

  const password = settings.password?.startsWith?.('enc:v1:')
    ? unsealSecret(settings.password)
    : settings.password;

  const options = {
    host: settings.host,
    port,
    secure,
    ...(port === 587 ? { requireTLS: true } : {}),
  };
  if (settings.user) {
    options.auth = {
      user: settings.user,
      pass: String(password || '').replace(/\s+/g, '') || undefined,
    };
  }
  return nodemailer.createTransport(options);
}

/** Eén gewoon mailboxadres, zonder regeleinden of extra koppen. */
export function isSafeMailbox(value) {
  const address = String(value || '').trim();
  if (!address || address.length > 254 || /[\r\n\0]/.test(address)) return false;
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address);
}

export async function sendMail({ to, subject, text, html, ignoreEnabled = false }) {
  if (!isSafeMailbox(to)) {
    return { sent: false, reason: 'Ongeldig e-mailadres' };
  }
  const settings = await getMailSettingsForTransport();
  const configured = isSmtpConfigured(settings);
  if (!ignoreEnabled && !settings.enabled) {
    console.info('[Mail] overgeslagen (E-mail versturen uit):', subject, maskEmail(to));
    return { sent: false, reason: 'Mailserver staat uit of is niet volledig ingesteld' };
  }
  if (!configured || (!ignoreEnabled && !isMailReady(settings))) {
    return { sent: false, reason: 'Mailserver staat uit of is niet volledig ingesteld' };
  }
  if (!settings.user?.trim() || !settings.password) {
    return { sent: false, reason: 'Vul gebruikersnaam en app-wachtwoord in' };
  }

  const transporter = buildTransport(settings);
  const fromName = sanitizeFromName(settings.fromName);
  const from = fromName ? `"${fromName}" <${settings.fromEmail}>` : settings.fromEmail;

  const htmlBody = html || escapeHtml(text || '').replace(/\n/g, '<br>');
  const attachments = [];
  if (String(htmlBody).includes(`cid:${MAIL_BRAND.logoCid}`)) {
    const logo = logoAttachment();
    if (logo) attachments.push(logo);
  }

  const info = await transporter.sendMail({
    from,
    to,
    subject,
    text,
    html: htmlBody,
    ...(attachments.length ? { attachments } : {}),
  });

  const rejected = Array.isArray(info.rejected) ? info.rejected.filter(Boolean) : [];
  if (rejected.length) {
    return {
      sent: false,
      reason: `Server weigerde ontvanger: ${rejected.join(', ')}`,
      messageId: info.messageId || null,
      response: info.response || '',
    };
  }

  return {
    sent: true,
    messageId: info.messageId || null,
    accepted: info.accepted || [],
    response: info.response || '',
  };
}

export async function verifyMailConnection(settingsOverride) {
  const settings = settingsOverride
    ? {
        ...settingsOverride,
        password: unsealSecret(settingsOverride.password || ''),
      }
    : await getMailSettingsForTransport();
  if (!settings.host?.trim()) {
    throw new Error('Vul eerst de SMTP-host in');
  }
  const transporter = buildTransport(settings);
  await transporter.verify();
  return true;
}

export function inviteEmailContent({ name, link, template }) {
  const templates = resolveMailTemplates(template ? { invite: template } : null);
  return renderMail(templates.invite, { naam: name, link }, { templateKey: 'invite' });
}

function safeAppUrl() {
  try {
    return resolvePublicAppUrl();
  } catch {
    return '';
  }
}

export async function trySendInviteEmail({ email, name, link }) {
  const settings = await getMailSettings();
  if (!isMailReady(settings)) {
    return { sent: false, reason: friendlyMailReason('not_configured') };
  }
  try {
    const templates = resolveMailTemplates(settings.templates);
    const { subject, text, html } = inviteEmailContent({
      name,
      link,
      template: templates.invite,
    });
    const result = await sendMail({ to: email, subject, text, html });
    const interpreted = interpretSendMailResult(result);
    if (!interpreted.sent) {
      console.error('[Mail] Uitnodiging niet verstuurd:', interpreted.reason);
    }
    return interpreted;
  } catch (err) {
    console.error('[Mail] Uitnodiging versturen mislukt:', err.message);
    return { sent: false, reason: friendlyMailReason(err.message) };
  }
}

export async function trySendScheduledConfirmation({ person, service }) {
  if (!person?.email || !service) return { sent: false, reason: friendlyMailReason('no_email') };
  const settings = await getMailSettings();
  if (!isMailReady(settings)) return { sent: false, reason: friendlyMailReason('not_configured') };
  try {
    const templates = resolveMailTemplates(settings.templates);
    const content = renderMail(
      templates.scheduled,
      {
        naam: person.name,
        datum: formatDutyDate(service.date),
        tijd: service.time || '',
        dienst: dienstLabel(service.type),
        link: safeAppUrl(),
      },
      { templateKey: 'scheduled' },
    );
    const result = await sendMail({ to: person.email, ...content });
    const interpreted = interpretSendMailResult(result);
    if (!interpreted.sent) {
      console.error('[Mail] Bevestiging niet verstuurd', person.id, interpreted.reason);
    }
    return interpreted;
  } catch (err) {
    console.error('[Mail] Bevestiging mislukt', person.id, err.message);
    return { sent: false, reason: friendlyMailReason(err.message) };
  }
}

export async function notifyPlanningReady() {
  const settings = await getMailSettings();
  if (!isMailReady(settings)) {
    return { sent: 0, failed: 0, skipped: 0, reason: 'not_configured' };
  }
  const people = await prisma.person.findMany({
    where: { active: true, email: { not: null }, passwordHash: { not: null } },
  });
  const templates = resolveMailTemplates(settings.templates);
  const link = safeAppUrl();
  return sendBulk(people, (person) =>
    renderMail(templates.planningReady, { naam: person.name, link }, { templateKey: 'planningReady' }),
  );
}

export function passwordResetEmailContent({ name, link }) {
  const subject = 'Wachtwoord resetten — VVL Planning App';
  const text = `Hoi ${name},

Je hebt gevraagd om je wachtwoord te resetten voor de VVL Planning App.

Stel een nieuw wachtwoord in via deze link (24 uur geldig):
${link}

Heb je dit niet aangevraagd? Negeer deze e-mail.

Groet,
V.V. Lekkerkerk`;
  const branded = wrapBrandedEmail({
    text,
    ctaLabel: ctaLabelForTemplateKey('passwordReset'),
    ctaUrl: link,
  });
  return { subject, text: branded.text, html: branded.html };
}

export async function trySendPasswordResetEmail({ email, name, link }) {
  const settings = await getMailSettings();
  if (!isSmtpConfigured(settings)) {
    return { sent: false, reason: friendlyMailReason('not_configured') };
  }
  try {
    const { subject, text, html } = passwordResetEmailContent({ name, link });
    const result = await sendMail({ to: email, subject, text, html, ignoreEnabled: true });
    const interpreted = interpretSendMailResult(result);
    if (!interpreted.sent) {
      console.error('[Mail] Wachtwoord-reset niet verstuurd:', interpreted.reason);
    }
    return interpreted;
  } catch (err) {
    console.error('[Mail] Wachtwoord-reset mislukt:', err.message);
    return { sent: false, reason: friendlyMailReason(err.message) };
  }
}

function formatDeadline(d) {
  if (!d) return '';
  return new Date(d).toLocaleDateString('nl-NL', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function volunteerOpenEmail({ name, deadline, appUrl }) {
  const subject = 'Inschrijven kantinediensten V.V. Lekkerkerk';
  const deadlineText = deadline
    ? `Je kunt je inschrijven tot ${formatDeadline(deadline)}.`
    : 'Schrijf je zo snel mogelijk in via de app.';
  const link = String(appUrl || '').trim();
  const text = `Hoi ${name},

De bardiensten voor de komende weken staan open.
${deadlineText}

Log in via: ${link || 'de VVL Planning App'}

Groet,
V.V. Lekkerkerk`;
  const branded = wrapBrandedEmail({
    text,
    ctaLabel: 'Open de app',
    ctaUrl: link,
  });
  return { subject, text: branded.text, html: branded.html };
}

export function mandatoryOpenEmail({ name, appUrl }) {
  const subject = 'Verplichte bardienst — nog inschrijven';
  const link = String(appUrl || '').trim();
  const text = `Hoi ${name},

Je staat genoteerd voor een verplichte bardienst.
De vrijwilligersfase is afgelopen; schrijf je nu in op een open dienst via de app.
Als je je niet inschrijft, kan de coördinator je team toewijzen.

Log in via: ${link || 'de VVL Planning App'}

Groet,
V.V. Lekkerkerk`;
  const branded = wrapBrandedEmail({
    text,
    ctaLabel: 'Open de app',
    ctaUrl: link,
  });
  return { subject, text: branded.text, html: branded.html };
}

async function sendBulk(people, buildContent) {
  const settings = await getMailSettings();
  if (!isMailReady(settings)) {
    return { sent: 0, failed: 0, skipped: people.length, reason: 'not_configured' };
  }

  let sent = 0;
  let failed = 0;
  for (const person of people) {
    if (!person.email) {
      failed += 1;
      continue;
    }
    try {
      const { subject, text, html } = buildContent(person);
      const result = await sendMail({ to: person.email, subject, text, html });
      if (result?.sent) {
        sent += 1;
      } else {
        console.error('[Mail] Bulk niet verstuurd voor persoon #' + person.id, maskEmail(person.email), result?.reason || 'onbekend');
        failed += 1;
      }
    } catch (err) {
      console.error('[Mail] Bulk mislukt voor persoon #' + person.id, maskEmail(person.email), err.message);
      failed += 1;
    }
  }
  return { sent, failed, skipped: 0 };
}

export async function notifyVolunteers({ deadline, appUrl }) {
  const people = await prisma.person.findMany({
    where: {
      active: true,
      email: { not: null },
      passwordHash: { not: null },
      obligation: 'NONE',
    },
  });
  return sendBulk(people, (p) =>
    volunteerOpenEmail({ name: p.name, deadline, appUrl }),
  );
}

export function swapCommitteeEmailContent({
  name,
  requesterName,
  counterpartyName,
  fromLabel,
  toLabel,
  appUrl,
}) {
  const base = String(appUrl || '').replace(/\/$/, '');
  const link = base ? `${base}/beheer?tab=ruilen` : '';
  const subject = 'Ruilverzoek ter goedkeuring — VVL Planning App';
  const text = `Hoi ${name},

${requesterName} en ${counterpartyName} zijn allebei akkoord met een ruil. Die wacht nu op de barcommissie.

${requesterName}: ${fromLabel}
${counterpartyName}: ${toLabel}

Keur goed of wijs af via Beheer → Ruilen${link ? `:\n${link}` : '.'}

Groet,
V.V. Lekkerkerk`;
  const branded = wrapBrandedEmail({
    text,
    ctaLabel: ctaLabelForTemplateKey('swap'),
    ctaUrl: link,
  });
  return { subject, text: branded.text, html: branded.html };
}

export async function notifyBarcommissieOfPendingSwap({
  requesterName,
  counterpartyName,
  fromLabel,
  toLabel,
  appUrl,
}) {
  const people = await prisma.person.findMany({
    where: { active: true, email: { not: null } },
  });
  let recipients = people.filter((p) => canonicalAccessRole(p.role) === 'Barcommissie');
  if (!recipients.length) {
    recipients = people.filter((p) => canonicalAccessRole(p.role) === 'Admin');
  }
  return sendBulk(recipients, (p) =>
    swapCommitteeEmailContent({
      name: p.name,
      requesterName,
      counterpartyName,
      fromLabel,
      toLabel,
      appUrl,
    }),
  );
}

export async function notifyMandatory({ appUrl }) {
  const people = await prisma.person.findMany({
    where: {
      active: true,
      email: { not: null },
      obligation: { in: ['FULL', 'VR18'] },
    },
  });
  return sendBulk(people, (p) => mandatoryOpenEmail({ name: p.name, appUrl }));
}
