import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import App from "./App.tsx";
import AcceptInvitePage from "./AcceptInvitePage.tsx";
import ActivateAccountPage from "./ActivateAccountPage.tsx";
import ProgressPage from "./ProgressPage.tsx";
import ReportPage from "./ReportPage.tsx";
import { readAuthSession, resolveLandingRouteForUser } from "./lib/authSession.ts";
import { registerPwaUpdates } from "./pwa.ts";

registerPwaUpdates();

export function LegacyRouteRedirect({ target }: { target: "uploads" | "module_imports" | "admin" }) {
	const session = readAuthSession();
	if (!session?.token) {
		return <Navigate to="/" replace />;
	}
	if (target === "admin") {
		const isAdmin =
			session.isSuperAdmin ||
			["superadmin", "admin"].includes((session.role || "").toLowerCase());
		return <Navigate to={isAdmin ? "/iam" : resolveLandingRouteForUser(session)} replace />;
	}
	if (target === "module_imports") {
		return <Navigate to="/uploads?section=existing_modules" replace />;
	}
	return <Navigate to="/uploads" replace />;
}

try {
	let theme = localStorage.getItem("theme");
	if (theme === "system" || !theme) {
		theme = window.matchMedia("(prefers-color-scheme: dark)").matches
			? "dark"
			: "light";
	}
	document.documentElement.classList.add(theme);
} catch {
	// Theme initialization is optional; next-themes will apply the default.
}

createRoot(document.getElementById("root")!).render(
	<BrowserRouter>
		<Routes>
			<Route path="/invite/:token" element={<AcceptInvitePage />} />
			<Route path="/activate-account" element={<ActivateAccountPage />} />
			<Route path="/activate-account/:token" element={<ActivateAccountPage />} />
			<Route path="/progress/:token" element={<ProgressPage />} />
			<Route path="/reports/:id" element={<ReportPage />} />
			<Route path="/upload" element={<LegacyRouteRedirect target="module_imports" />} />
			<Route path="/office-data-upload/login" element={<Navigate to="/" replace />} />
			<Route path="/office-data-upload" element={<LegacyRouteRedirect target="uploads" />} />
			<Route path="/@admin" element={<LegacyRouteRedirect target="admin" />} />
			<Route path="/news/@admin" element={<LegacyRouteRedirect target="admin" />} />
			<Route path="*" element={<App />} />
		</Routes>
	</BrowserRouter>,
);
