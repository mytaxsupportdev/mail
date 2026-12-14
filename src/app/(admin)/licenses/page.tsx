import { redirect } from "next/navigation";

/** Hober Box includes every feature without a license, so there is nothing to buy or activate here. */
export default function LicensesPage() {
	redirect("/admin");
}
