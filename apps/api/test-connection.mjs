import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

const adapter = new PrismaPg({ connectionString: 'postgresql://vulnguardian:vulnguardian_dev@localhost:5432/vulnguardian?schema=public' });
const prisma = new PrismaClient({ adapter });

await prisma.$connect();
console.log('Connected!');
const res = await prisma.$queryRaw`SELECT 1;`;
console.log('Query result:', res);
await prisma.$disconnect();