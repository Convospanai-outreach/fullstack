const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

if (process.env.NODE_ENV === 'production' || process.env.ALLOW_AUDIT_USER !== 'yes') {
    // Creates a user with a fixed, public password. NODE_ENV says nothing about which database
    // DATABASE_URL points at, so this only runs when explicitly opted in (never against production).
    throw new Error('create-audit-user needs ALLOW_AUDIT_USER=yes and must not run with NODE_ENV=production');
}
const prisma = new PrismaClient();

async function main() {
    const email = 'audit_user@example.com';
    const password = 'AuditPassword123!';
    const hashedPassword = await bcrypt.hash(password, 10);
    
    await prisma.user.upsert({
        where: { email },
        update: { password: hashedPassword },
        create: {
            email,
            password: hashedPassword,
            name: 'Audit User',
            role: 'admin', // assuming role might be required or useful
        },
    });
    console.log('Audit user seeded successfully!');
}

main().catch(console.error).finally(() => prisma.$disconnect());
