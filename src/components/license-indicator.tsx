"use client";

/**
 * Hober Box includes every feature without a license, so there is no "Upgrade" badge to show.
 * Kept as a component because the app layouts (and plugins, through the SDK host facade) still render it.
 */
export function LicenseIndicator() {
	return null;
}
