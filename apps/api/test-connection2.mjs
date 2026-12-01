import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';

const adapter = new PrismaPg({
  host: 'localhost',
  port: 5432,
  database: 'vulnguardian',
  user: 'vulnguardian',
  password: 'vulnguardian_dev',
});
const prisma = new PrismaClient({ adapter });

await prisma.$connect();
console.log('Connected!');
const res = await prisma.$queryRaw`SELECT 1;`;
console.log('Query result:', res);
await prisma.$disconnect();