// Bottom navigation, in thumb reach. Tabs are added here as features ship.
import { NavLink, useLocation } from "react-router";

const ICONS: Record<string, string> = {
  today: "M6.5 8v8M17.5 8v8M3.5 10v4M20.5 10v4M6.5 12h11",
  activity: "M4 9h16M8 3v4M16 3v4M5 6h14v14H5zM9 13h.01M12 13h.01M15 13h.01M9 16.5h.01M12 16.5h.01",
  progress: "M4 19V5M4 19h16M8 15l4-4 3 3 5-6",
  library: "M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h10M9 8h5",
  coach: "M5 5h14v10H10l-4 4v-4H5zM9 9h6M9 12h4",
};

const TABS = [
  { to: "/", label: "Today", icon: "today" },
  { to: "/activity", label: "Activity", icon: "activity" },
  { to: "/coach", label: "Coach", icon: "coach" },
  { to: "/progress", label: "Progress", icon: "progress" },
  { to: "/library", label: "Library", icon: "library" },
];
// Settings open from the round button at the top of Today; Training setup from Activity.

export function TabBar() {
  const { pathname } = useLocation();
  return (
    <nav className="tabbar" aria-label="Main">
      {TABS.map((t) => (
        <NavLink key={t.to} to={t.to} end className={({ isActive }) => (isActive || (t.to === "/activity" && pathname === "/setup") ? "active" : "")}>
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d={ICONS[t.icon]} />
          </svg>
          {t.label}
        </NavLink>
      ))}
    </nav>
  );
}
