-- Align RoleName enum with PEP Brands FDE Assignment roles without modifying existing data
ALTER TYPE "RoleName" ADD VALUE IF NOT EXISTS 'CREATOR';
ALTER TYPE "RoleName" ADD VALUE IF NOT EXISTS 'CREATOR_APPROVER';
