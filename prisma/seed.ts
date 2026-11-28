import { PrismaClient, RoleName } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

const BCRYPT_ROUNDS = 12;

const ROLES: Array<{ name: RoleName; description: string }> = [
  {
    name: RoleName.CREATOR,
    description: "Create, upload, edit, and submit own purchase orders",
  },
  {
    name: RoleName.APPROVER,
    description: "Review and approve or reject submitted purchase orders",
  },
  {
    name: RoleName.CREATOR_APPROVER,
    description:
      "Can create own POs and approve/reject POs created by others (never own POs)",
  },
  {
    name: RoleName.ADMIN,
    description: "System administration and audit oversight (not an approval role)",
  },
  {
    name: RoleName.PROCUREMENT,
    description: "Legacy alias for Creator role",
  },
  {
    name: RoleName.FINANCE,
    description: "Legacy read-only audit & financial oversight role",
  },
];

const SEED_USERS: Array<{
  email: string;
  name: string;
  role: RoleName;
  passwordEnvKey: string;
}> = [
  // Four required PEP Brands FDE Assignment test accounts
  {
    email: "creator1@mcaffeine.local",
    name: "Creator One (Ops Executive)",
    role: RoleName.CREATOR,
    passwordEnvKey: "SEED_CREATOR1_PASSWORD",
  },
  {
    email: "creator2@mcaffeine.local",
    name: "Creator Two (Ops Executive)",
    role: RoleName.CREATOR,
    passwordEnvKey: "SEED_CREATOR2_PASSWORD",
  },
  {
    email: "approver1@mcaffeine.local",
    name: "Approver One (Finance Manager)",
    role: RoleName.APPROVER,
    passwordEnvKey: "SEED_APPROVER1_PASSWORD",
  },
  {
    email: "lead1@mcaffeine.local",
    name: "Operations Lead (Creator + Approver)",
    role: RoleName.CREATOR_APPROVER,
    passwordEnvKey: "SEED_LEAD1_PASSWORD",
  },
  // System administrator (audit & administration only; cannot approve POs)
  {
    email: "admin@mcaffeine.local",
    name: "System Admin",
    role: RoleName.ADMIN,
    passwordEnvKey: "SEED_ADMIN_PASSWORD",
  },
];

async function main() {
  const isProd = process.env.NODE_ENV === "production";

  if (isProd && process.env.ALLOW_PROD_SEED !== "true") {
    throw new Error(
      "Refusing to run development seed script in production. Set ALLOW_PROD_SEED=true and explicit per-role password env vars if intentional."
    );
  }

  // 1. Idempotently seed roles
  const roleMap = new Map<RoleName, string>();
  for (const role of ROLES) {
    const record = await prisma.role.upsert({
      where: { name: role.name },
      update: { description: role.description },
      create: { name: role.name, description: role.description },
    });
    roleMap.set(role.name, record.id);
  }

  // 2. Idempotently seed accounts (passwords always supplied via environment variables)
  const fallbackDevPassword = process.env.SEED_DEFAULT_PASSWORD;
  const rotateExisting = process.env.ROTATE_EXISTING_PASSWORDS === "true";

  for (const account of SEED_USERS) {
    const roleId = roleMap.get(account.role);
    if (!roleId) {
      throw new Error(`Role ${account.role} was not initialized.`);
    }

    const existing = await prisma.user.findUnique({
      where: { email: account.email },
      select: { id: true },
    });

    if (existing) {
      let nextPasswordHash: string | undefined;
      if (rotateExisting) {
        const rawPassword =
          process.env[account.passwordEnvKey] ||
          (isProd ? "" : fallbackDevPassword);
        if (!rawPassword) {
          throw new Error(
            isProd
              ? `Missing required password env var ${account.passwordEnvKey} for password rotation.`
              : `Missing rotation password for ${account.email}: set ${account.passwordEnvKey} or SEED_DEFAULT_PASSWORD in .env.`
          );
        }
        nextPasswordHash = await bcrypt.hash(rawPassword, BCRYPT_ROUNDS);
      }

      await prisma.user.update({
        where: { email: account.email },
        data: {
          name: account.name,
          roleId,
          isActive: true,
          ...(nextPasswordHash ? { passwordHash: nextPasswordHash } : {}),
        },
      });
    } else {
      const rawPassword =
        process.env[account.passwordEnvKey] ||
        (isProd ? "" : fallbackDevPassword);
      if (!rawPassword) {
        throw new Error(
          isProd
            ? `Missing required password env var ${account.passwordEnvKey} for production seeding.`
            : `Missing seed password for ${account.email}: set ${account.passwordEnvKey} or SEED_DEFAULT_PASSWORD in .env.`
        );
      }

      const passwordHash = await bcrypt.hash(rawPassword, BCRYPT_ROUNDS);
      await prisma.user.create({
        data: {
          email: account.email,
          name: account.name,
          passwordHash,
          roleId,
          isActive: true,
        },
      });
    }
  }

  console.log(
    JSON.stringify({
      event: "seed_complete",
      rolesSeeded: ROLES.length,
      usersSeeded: SEED_USERS.length,
      accounts: SEED_USERS.map((u) => ({ email: u.email, role: u.role })),
    })
  );
}

main()
  .catch((err) => {
    console.error(
      "Seed failed:",
      err instanceof Error ? err.message : String(err)
    );
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
