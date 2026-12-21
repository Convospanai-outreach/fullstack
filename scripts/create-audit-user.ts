
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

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

    const user = await prisma.user.upsert({
        where: { email },
        update: {
            password: hashedPassword,
            emailVerified: new Date(),
        },
        create: {
            email,
            name: 'Audit User',
            password: hashedPassword,
            emailVerified: new Date(),
            role: 'USER', // Adjust if you have specific enums like 'ADMIN' or 'ENTERPRISE'
        },
    });

    console.log(`User ${user.email} upserted successfully.`);
}

main()
    .catch((e) => {
        console.error(e);
        process.exit(1);
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
