import { Icon, type IconName } from "../icons.tsx";

const upcoming: { name: string; description: string; icon: IconName }[] = [
  { name: "Email marketing", description: "Send drop announcements and newsletters to your customers.", icon: "inbox" },
  { name: "Reviews", description: "Collect and show product reviews on your site.", icon: "star" },
  { name: "Shipping labels", description: "Buy and print labels for paid orders.", icon: "box" },
  { name: "Analytics", description: "See visits, conversion and top products.", icon: "list" },
];

/** Placeholder for third-party apps and integrations. */
export function AppsView() {
  return (
    <>
      <header className="view-header">
        <div>
          <h1>Apps</h1>
          <p className="muted">Extend your store with integrations. Coming soon.</p>
        </div>
      </header>
      <div className="apps-grid">
        {upcoming.map((a) => (
          <div key={a.name} className="card app-tile">
            <span className="app-icon">
              <Icon name={a.icon} />
            </span>
            <div>
              <div className="theme-title">
                <h3>{a.name}</h3>
                <span className="pill">Soon</span>
              </div>
              <p className="muted">{a.description}</p>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
