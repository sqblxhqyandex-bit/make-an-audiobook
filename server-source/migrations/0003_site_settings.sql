-- Public site settings; preserve subsequent owner changes on repeated deploys.
CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);

INSERT OR IGNORE INTO site_settings (key, value) VALUES (
  'analyticsTags',
  '{"ga4":"G-KDK06TB5K8","clarity":"zm8wcencvl","cloudflare":"f4ee235dbb17405db9e843cbb932bb20","plausible":{"src":"https://plausible.shipsolo.io/js/script.js","domain":"makeanaudiobook.com"}}'
);
