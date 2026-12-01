#!/usr/bin/env node
// Seed script for VulnGuardian API
// Populates Vulnerabilities, CWEs, OWASP Categories, and their mappings
// Run with: npx prisma db seed

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

const adapter = new PrismaPg({
  host: 'localhost',
  port: 5432,
  database: 'vulnguardian',
  user: 'vulnguardian',
  password: 'vulnguardian_dev',
});

const prisma = new PrismaClient({ adapter });

async function main() {
  console.log('🌱 Starting database seed...');

  // ============================================================
  // VULNERABILITIES
  // ============================================================
  // These match the security engine detectors
  const vulnerabilities = [
    {
      slug: 'sql-injection',
      name: 'SQL Injection',
      description:
        'Injection of malicious SQL code via user input, allowing attackers to execute arbitrary database commands.',
      severity: 'HIGH',
    },
    {
      slug: 'xss',
      name: 'Cross-Site Scripting (XSS)',
      description:
        'Injection of malicious scripts into web pages viewed by other users, enabling session hijacking, defacement, and credential theft.',
      severity: 'HIGH',
    },
    {
      slug: 'path-traversal',
      name: 'Path Traversal',
      description:
        'Manipulation of file paths using sequences like "../" to access files outside the intended directory, leading to sensitive file disclosure.',
      severity: 'HIGH',
    },
    {
      slug: 'command-injection',
      name: 'Command Injection',
      description:
        'Injection of arbitrary system commands through vulnerable application inputs, allowing full server compromise.',
      severity: 'CRITICAL',
    },
    {
      slug: 'hardcoded-credentials',
      name: 'Hardcoded Credentials',
      description:
        'Secrets such as API keys, passwords, or tokens embedded in source code, configuration files, or version control history.',
      severity: 'HIGH',
    },
    {
      slug: 'improper-authentication',
      name: 'Improper Authentication',
      description:
        'Flawed authentication mechanisms including weak password policies, missing MFA, session fixation, and broken access control.',
      severity: 'HIGH',
    },
  ];

  console.log('\n📦 Seeding Vulnerabilities...');
  for (const vuln of vulnerabilities) {
    await prisma.vulnerability.upsert({
      where: { slug: vuln.slug },
      update: { name: vuln.name, description: vuln.description, severity: vuln.severity },
      create: vuln,
    });
    console.log(`  ✓ ${vuln.name} (${vuln.slug}) - ${vuln.severity}`);
  }

  // ============================================================
  // CWEs
  // ============================================================
  const cwes = [
    {
      identifier: 'CWE-89',
      name: 'Improper Neutralization of Special Elements used in an SQL Command',
      description:
        'The product constructs all or part of an SQL command using externally-influenced input from an upstream component, but it does not neutralize or incorrectly neutralizes special elements that could modify the intended SQL command when it is sent to a downstream component.',
    },
    {
      identifier: 'CWE-79',
      name: 'Improper Neutralization of Input During Web Page Generation',
      description:
        'The product does not neutralize or incorrectly neutralizes user-controllable input before it is placed in output that is used as a web page that is served to other users.',
    },
    {
      identifier: 'CWE-22',
      name: 'Improper Limitation of a Pathname to a Restricted Directory',
      description:
        'The product uses external input to construct a pathname that is intended to identify a file or directory that is located underneath a restricted parent directory, but the product does not properly neutralize special elements within the pathname that can cause the pathname to resolve to a location that is outside of the restricted directory.',
    },
    {
      identifier: 'CWE-78',
      name: 'Improper Neutralization of Special Elements used in an OS Command',
      description:
        'The product constructs all or part of an OS command using externally-influenced input from an upstream component, but it does not neutralize or incorrectly neutralizes special elements that could modify the intended OS command when it is sent to a downstream component.',
    },
    {
      identifier: 'CWE-798',
      name: 'Use of Hard-coded Credentials',
      description:
        'The product contains hard-coded credentials, such as a password or cryptographic key, which it uses for its own inbound authentication, outbound communication to external components, or encryption of internal data.',
    },
    {
      identifier: 'CWE-306',
      name: 'Missing Authentication for Critical Function',
      description:
        'The product does not perform any authentication for functionality that requires a provable user identity or consumes a significant amount of resources.',
    },
  ];

  console.log('\n📦 Seeding CWEs...');
  for (const cwe of cwes) {
    await prisma.cWE.upsert({
      where: { identifier: cwe.identifier },
      update: { name: cwe.name, description: cwe.description },
      create: cwe,
    });
    console.log(`  ✓ ${cwe.identifier} - ${cwe.name}`);
  }

  // ============================================================
  // OWASP CATEGORIES
  // ============================================================
  const owaspCategories = [
    {
      identifier: 'A03:2021',
      name: 'Injection',
      description:
        'Injection flaws, such as SQL, NoSQL, OS, and LDAP injection, occur when untrusted data is sent to an interpreter as part of a command or query. The attacker\'s hostile data can trick the interpreter into executing unintended commands or accessing data without proper authorization.',
    },
    {
      identifier: 'A01:2021',
      name: 'Broken Access Control',
      description:
        'Access control enforces policy such that users cannot act outside of their intended permissions. Failures typically lead to unauthorized information disclosure, modification, or destruction of all data or performing a business function outside the user\'s limits.',
    },
    {
      identifier: 'A07:2021',
      name: 'Identification and Authentication Failures',
      description:
        'Confirmation of the user\'s identity, authentication, and session management is critical to protect against authentication-related attacks. This category includes weaknesses related to credential stuffing, weak passwords, and session fixation.',
    },
  ];

  console.log('\n📦 Seeding OWASP Categories...');
  for (const category of owaspCategories) {
    await prisma.oWASPCategory.upsert({
      where: { identifier: category.identifier },
      update: { name: category.name, description: category.description },
      create: category,
    });
    console.log(`  ✓ ${category.identifier} - ${category.name}`);
  }

  // ============================================================
  // VULNERABILITY <-> CWE MAPPINGS
  // ============================================================
  // Many-to-many relationship between vulnerabilities and CWEs
  const vulnerabilityCweMappings = [
    { vulnerabilitySlug: 'sql-injection', cweIdentifier: 'CWE-89' },
    { vulnerabilitySlug: 'xss', cweIdentifier: 'CWE-79' },
    { vulnerabilitySlug: 'path-traversal', cweIdentifier: 'CWE-22' },
    { vulnerabilitySlug: 'command-injection', cweIdentifier: 'CWE-78' },
    { vulnerabilitySlug: 'hardcoded-credentials', cweIdentifier: 'CWE-798' },
    { vulnerabilitySlug: 'improper-authentication', cweIdentifier: 'CWE-306' },
  ];

  console.log('\n🔗 Seeding Vulnerability <-> CWE mappings...');
  for (const mapping of vulnerabilityCweMappings) {
    const vulnerability = await prisma.vulnerability.findUnique({
      where: { slug: mapping.vulnerabilitySlug },
    });
    const cwe = await prisma.cWE.findUnique({
      where: { identifier: mapping.cweIdentifier },
    });

    if (vulnerability && cwe) {
      await prisma.vulnerabilityCWE.upsert({
        where: {
          vulnerabilityId_cweId: {
            vulnerabilityId: vulnerability.id,
            cweId: cwe.id,
          },
        },
        update: {},
        create: {
          vulnerabilityId: vulnerability.id,
          cweId: cwe.id,
        },
      });
      console.log(
        `  ✓ ${mapping.vulnerabilitySlug} <-> ${mapping.cweIdentifier}`,
      );
    }
  }

  // ============================================================
  // VULNERABILITY <-> OWASP MAPPINGS
  // ============================================================
  // Many-to-many relationship between vulnerabilities and OWASP categories
  // SQL Injection, Command Injection -> A03:2021 (Injection)
  // Path Traversal, Improper Authentication -> A01:2021 (Broken Access Control)
  // XSS, Hardcoded Credentials, Improper Authentication -> A07:2021 (Identification and Authentication Failures)
  const vulnerabilityOwaspMappings = [
    { vulnerabilitySlug: 'sql-injection', owaspIdentifier: 'A03:2021' },
    { vulnerabilitySlug: 'command-injection', owaspIdentifier: 'A03:2021' },
    { vulnerabilitySlug: 'path-traversal', owaspIdentifier: 'A01:2021' },
    { vulnerabilitySlug: 'improper-authentication', owaspIdentifier: 'A01:2021' },
    { vulnerabilitySlug: 'xss', owaspIdentifier: 'A07:2021' },
    { vulnerabilitySlug: 'hardcoded-credentials', owaspIdentifier: 'A07:2021' },
    { vulnerabilitySlug: 'improper-authentication', owaspIdentifier: 'A07:2021' },
  ];

  console.log('\n🔗 Seeding Vulnerability <-> OWASP mappings...');
  for (const mapping of vulnerabilityOwaspMappings) {
    const vulnerability = await prisma.vulnerability.findUnique({
      where: { slug: mapping.vulnerabilitySlug },
    });
    const owaspCategory = await prisma.oWASPCategory.findUnique({
      where: { identifier: mapping.owaspIdentifier },
    });

    if (vulnerability && owaspCategory) {
      await prisma.vulnerabilityOWASP.upsert({
        where: {
          vulnerabilityId_owaspCategoryId: {
            vulnerabilityId: vulnerability.id,
            owaspCategoryId: owaspCategory.id,
          },
        },
        update: {},
        create: {
          vulnerabilityId: vulnerability.id,
          owaspCategoryId: owaspCategory.id,
        },
      });
      console.log(
        `  ✓ ${mapping.vulnerabilitySlug} <-> ${mapping.owaspIdentifier}`,
      );
    }
  }

  console.log('\n✅ Seed completed successfully!');
}

main()
  .catch((e) => {
    console.error('❌ Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });