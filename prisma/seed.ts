import { PrismaClient, RoleName } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

const BCRYPT_ROUNDS = 12;

const ROLES: Array<{ name: RoleName; description: string }> = [
  {
    name: RoleName.ADMIN,
    description: "Full system administration access",
  },
  {
    name: RoleName.PROCUREMENT,
    description: "Create, upload, edit, and submit purchase orders",
  },
  {
    name: RoleName.FINANCE,
    description: "Review financial data and audit purchase orders",
  },
  {
    name: RoleName.APPROVER,
    description: "Approve or reject submitted purchase orders",
  },
];

const DEV_USERS: Array<{
  email: string;
  name: string;
  role: RoleName;
  passwordEnvKey: string;
}> = [
  {
    email: "admin@mcaffeine.local",
    name: "System Admin",
    role: RoleName.ADMIN,
    passwordEnvKey: "SEED_ADMIN_PASSWORD",
  },
  {
    email: "procurement@mcaffeine.local",
    name: "Procurement Executive",
    role: RoleName.PROCUREMENT,
    passwordEnvKey: "SEED_PROCUREMENT_PASSWORD",
  },
  {
    email: "finance@mcaffeine.local",
    name: "Finance Reviewer",
    role: RoleName.FINANCE,
    passwordEnvKey: "SEED_FINANCE_PASSWORD",
  },
  {
    email: "approver@mcaffeine.local",
    name: "Finance Approver",
    role: RoleName.APPROVER,
    passwordEnvKey: "SEED_APPROVER_PASSWORD",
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

  // 2. Idempotently seed development accounts
  const fallbackDevPassword = process.env.SEED_DEFAULT_PASSWORD || "DevPass@123!";

  for (const account of DEV_USERS) {
    const rawPassword = process.env[account.passwordEnvKey] || (isProd ? "" : fallbackDevPassword);
    if (!rawPassword) {
      throw new Error(
        `Missing required password env var ${account.passwordEnvKey} for production seeding.`
      );
    }

    const roleId = roleMap.get(account.role);
    if (!roleId) {
      throw new Error(`Role ${account.role} was not initialized.`);
    }

    const existing = await prisma.user.findUnique({
      where: { email: account.email },
      select: { id: true },
    });

    if (existing) {
      // Idempotent update: ensure name, role, and active status match without needlessly rotating password
      await prisma.user.update({
        where: { email: account.email },
        data: {
          name: account.name,
          roleId,
          isActive: true,
        },
      });
    } else {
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
      usersSeeded: DEV_USERS.length,
      accounts: DEV_USERS.map((u) => ({ email: u.email, role: u.role })),
    })
  );
}

main()
  .catch((err) => {
    console.error("Seed failed:", err instanceof Error ? err.message : String(err));
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
