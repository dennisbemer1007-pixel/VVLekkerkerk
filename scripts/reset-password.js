/**
 * Wachtwoord opnieuw instellen (lokaal of beheerscript).
 * Usage:
 *   node scripts/reset-password.js <email> <nieuw-wachtwoord>
 *   npm run admin:reset -- <email> <nieuw-wachtwoord>
 *   RESET_EMAIL=<email> RESET_PASSWORD=<nieuw-wachtwoord> npm run admin:reset
 *   ADMIN_EMAIL=<email> ADMIN_PASSWORD=<nieuw-wachtwoord> npm run admin:reset
 */
import prisma from '../src/backend/lib/prisma.js';
import { hashPassword } from '../src/backend/lib/auth.js';

const email = (
  process.argv[2] ||
  process.env.RESET_EMAIL ||
  process.env.ADMIN_EMAIL ||
  ''
)
  .trim()
  .toLowerCase();
const password =
  process.argv[3] ||
  process.env.RESET_PASSWORD ||
  process.env.ADMIN_PASSWORD ||
  '';

if (!email || !password) {
  console.error(
    'Gebruik: node scripts/reset-password.js <email> <nieuw-wachtwoord> (of zet RESET_EMAIL/RESET_PASSWORD of ADMIN_EMAIL/ADMIN_PASSWORD)'
  );
  process.exit(1);
}

if (password.length < 8) {
  console.error('Wachtwoord moet minimaal 8 tekens lang zijn.');
  process.exit(1);
}

if (password.toLowerCase() === 'admin123') {
  console.error('Het standaardwachtwoord admin123 is niet toegestaan. Kies een sterk wachtwoord.');
  process.exit(1);
}

const person = await prisma.person.findUnique({ where: { email } });
if (!person) {
  console.error('Geen persoon met e-mail:', email);
  process.exit(1);
}

await prisma.person.update({
  where: { id: person.id },
  data: {
    passwordHash: await hashPassword(password),
    accountCreatedAt: person.accountCreatedAt ?? new Date(),
    inviteToken: null,
    inviteExpiresAt: null,
    active: true,
  },
});

console.log(`Wachtwoord bijgewerkt voor ${email} (${person.name}). Je kunt nu inloggen.`);

await prisma.$disconnect();
