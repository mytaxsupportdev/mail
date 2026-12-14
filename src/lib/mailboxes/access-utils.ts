import type { AppDatabase } from "@/db";

/** Hober Box includes mailbox sharing without a license (see `getLicenseEntitlements`). */
export async function isTeamMailboxSharingEnabled(_db: AppDatabase): Promise<boolean> {
	return true;
}
