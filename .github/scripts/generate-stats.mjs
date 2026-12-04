import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const TOKEN = process.env.GITHUB_TOKEN;
const LOGIN = process.env.GITHUB_USER || "Ronnykleiin";

if (!TOKEN) {
  console.error("Missing GITHUB_TOKEN environment variable.");
  process.exit(1);
}

const QUERY = `
  query ($login: String!) {
    user(login: $login) {
      followers {
        totalCount
      }
      pullRequests(first: 1) {
        totalCount
      }
      repositories(first: 100, ownerAffiliations: OWNER, isFork: false) {
        totalCount
        nodes {
          stargazerCount
          primaryLanguage {
            name
            color
          }
        }
      }
      contributionsCollection {
        totalCommitContributions
        restrictedContributionsCount
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              date
              contributionCount
            }
          }
        }
      }
    }
  }
`;

async function fetchStats() {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "User-Agent": "cyberpunk-profile-stats",
    },
    body: JSON.stringify({ query: QUERY, variables: { login: LOGIN } }),
  });

  if (!res.ok) {
    throw new Error(`GitHub GraphQL HTTP ${res.status}: ${await res.text()}`);
  }

  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(`GitHub GraphQL errors: ${JSON.stringify(json.errors)}`);
  }

  return json.data.user;
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildSvg(user) {
  const repos = user.repositories.nodes || [];
  const totalRepos = user.repositories.totalCount || 0;
  const followers = user.followers.totalCount || 0;
  const totalPRs = user.pullRequests.totalCount || 0;
  const totalStars = repos.reduce((sum, r) => sum + (r.stargazerCount || 0), 0);

  const calendar = user.contributionsCollection.contributionCalendar;
  const totalContributions = calendar.totalContributions || 0;
  const totalCommits =
    (user.contributionsCollection.totalCommitContributions || 0) +
    (user.contributionsCollection.restrictedContributionsCount || 0);

  // Last 30 days of contributions
  const allDays = (calendar.weeks || []).flatMap((w) => w.contributionDays || []);
  const last30 = allDays.slice(-30);
  const maxDay = Math.max(1, ...last30.map((d) => d.contributionCount));

  // Chart geometry (right panel)
  const chartX = 365;
  const chartY = 56;
  const chartW = 500;
  const chartH = 74;

  const points = last30.map((d, idx) => {
    const x =
      last30.length > 1
        ? chartX + (idx / (last30.length - 1)) * chartW
        : chartX + chartW / 2;
    const y = chartY + chartH - (d.contributionCount / maxDay) * (chartH - 10);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), count: d.contributionCount };
  });

  const linePoints = points.map((p) => `${p.x},${p.y}`).join(" ");
  const areaPoints = points.length
    ? `${chartX},${chartY + chartH} ${linePoints} ${chartX + chartW},${chartY + chartH}`
    : "";

  // Top 5 primary languages across owned non-fork repos
  const langCounts = new Map();
  for (const r of repos) {
    if (!r.primaryLanguage?.name) continue;
    const name = r.primaryLanguage.name;
    const prev = langCounts.get(name) || { name, count: 0 };
    prev.count += 1;
    langCounts.set(name, prev);
  }

  const cyberPalette = ["#00f0ff", "#ff2a85", "#fcee09", "#a855f7", "#22d3ee"];
  const sortedLangs = [...langCounts.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
  const langTotal = sortedLangs.reduce((s, l) => s + l.count, 0) || 1;

  let barCursor = 365;
  const barW = 500;
  const langSegments = sortedLangs.map((l, i) => {
    const pct = (l.count / langTotal) * 100;
    const w = i === sortedLangs.length - 1 ? 365 + barW - barCursor : Math.round((l.count / langTotal) * barW);
    const seg = {
      name: l.name,
      pct: pct.toFixed(0),
      color: cyberPalette[i % cyberPalette.length],
      x: barCursor,
      w: Math.max(4, w),
    };
    barCursor += w;
    return seg;
  });

  const legendItems = langSegments
    .map((seg, idx) => {
      const lx = 365 + idx * 102;
      return `
        <g transform="translate(${lx}, 196)">
          <rect x="0" y="-8" width="8" height="8" rx="2" fill="${seg.color}" />
          <text x="13" y="0" class="mono" font-size="10.5" fill="#cbd5e1">${escapeXml(seg.name)} <tspan fill="${seg.color}">${seg.pct}%</tspan></text>
        </g>`;
    })
    .join("");

  const barRects = langSegments
    .map(
      (seg) =>
        `<rect x="${seg.x}" y="168" width="${seg.w}" height="10" fill="${seg.color}" />`
    )
    .join("");

  const dots = points
    .filter((p) => p.count > 0)
    .map(
      (p) =>
        `<circle cx="${p.x}" cy="${p.y}" r="2.6" fill="#fcee09" stroke="#070913" stroke-width="1" />`
    )
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 230" width="100%" height="230" role="img" aria-label="Cyberpunk GitHub Telemetry">
  <defs>
    <linearGradient id="panel-bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#070913" />
      <stop offset="100%" stop-color="#0d1326" />
    </linearGradient>
    <linearGradient id="area-grad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#00f0ff" stop-opacity="0.38" />
      <stop offset="100%" stop-color="#ff2a85" stop-opacity="0.03" />
    </linearGradient>
    <clipPath id="lang-bar-clip">
      <rect x="365" y="168" width="500" height="10" rx="5" />
    </clipPath>
    <filter id="neon-glow" x="-10%" y="-10%" width="120%" height="120%">
      <feGaussianBlur stdDeviation="2" result="blur" />
      <feMerge>
        <feMergeNode in="blur" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>
  </defs>
  <style>
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace; }
  </style>

  <!-- Card Background -->
  <rect x="1" y="1" width="898" height="228" rx="10" fill="url(#panel-bg)" stroke="#00f0ff" stroke-opacity="0.55" stroke-width="1.5" />

  <!-- Corner Accents -->
  <path d="M 1 20 L 1 1 L 24 1" fill="none" stroke="#ff2a85" stroke-width="2.5" />
  <path d="M 876 229 L 899 229 L 899 210" fill="none" stroke="#ff2a85" stroke-width="2.5" />

  <!-- Vertical Divider -->
  <line x1="335" y1="22" x2="335" y2="208" stroke="#1e293b" stroke-width="1.5" />

  <!-- Left Panel: System Telemetry -->
  <text x="26" y="34" class="mono" font-size="13" font-weight="700" fill="#00f0ff" letter-spacing="1.5">// SYSTEM TELEMETRY</text>
  <text x="26" y="52" class="mono" font-size="10.5" fill="#64748b">NODE: @${escapeXml(LOGIN)}</text>

  <g transform="translate(26, 82)">
    <text x="0" y="0" class="mono" font-size="11.5" fill="#94a3b8">CONTRIBUTIONS (1Y)</text>
    <text x="285" y="0" text-anchor="end" class="mono" font-size="14" font-weight="700" fill="#fcee09">${totalContributions}</text>

    <text x="0" y="28" class="mono" font-size="11.5" fill="#94a3b8">COMMITS (1Y)</text>
    <text x="285" y="28" text-anchor="end" class="mono" font-size="14" font-weight="700" fill="#00f0ff">${totalCommits}</text>

    <text x="0" y="56" class="mono" font-size="11.5" fill="#94a3b8">REPOSITORIES</text>
    <text x="285" y="56" text-anchor="end" class="mono" font-size="14" font-weight="700" fill="#f8fafc">${totalRepos}</text>

    <text x="0" y="84" class="mono" font-size="11.5" fill="#94a3b8">PULL REQUESTS</text>
    <text x="285" y="84" text-anchor="end" class="mono" font-size="14" font-weight="700" fill="#ff2a85">${totalPRs}</text>

    <text x="0" y="112" class="mono" font-size="11.5" fill="#94a3b8">FOLLOWERS / STARS</text>
    <text x="285" y="112" text-anchor="end" class="mono" font-size="14" font-weight="700" fill="#00f0ff">${followers} / ${totalStars}</text>
  </g>

  <!-- Right Panel: 30-Day Activity Signal -->
  <text x="365" y="34" class="mono" font-size="13" font-weight="700" fill="#ff2a85" letter-spacing="1.5">// 30-DAY ACTIVITY SIGNAL</text>
  <text x="865" y="34" text-anchor="end" class="mono" font-size="10.5" fill="#64748b">PEAK: ${maxDay} / DAY</text>

  <!-- Chart Grid -->
  <g stroke="#1e293b" stroke-width="1" stroke-dasharray="3 3">
    <line x1="${chartX}" y1="${chartY}" x2="${chartX + chartW}" y2="${chartY}" />
    <line x1="${chartX}" y1="${chartY + chartH / 2}" x2="${chartX + chartW}" y2="${chartY + chartH / 2}" />
    <line x1="${chartX}" y1="${chartY + chartH}" x2="${chartX + chartW}" y2="${chartY + chartH}" />
  </g>

  ${areaPoints ? `<polygon points="${areaPoints}" fill="url(#area-grad)" />` : ""}
  ${linePoints ? `<polyline points="${linePoints}" fill="none" stroke="#00f0ff" stroke-width="2.2" filter="url(#neon-glow)" />` : ""}
  ${dots}

  <!-- Top Languages -->
  <text x="365" y="156" class="mono" font-size="11.5" font-weight="700" fill="#fcee09" letter-spacing="1.2">// TOP LANGUAGES</text>
  <rect x="365" y="168" width="500" height="10" rx="5" fill="#1e293b" />
  <g clip-path="url(#lang-bar-clip)">
    ${barRects}
  </g>
  ${legendItems}
</svg>
`;
}

const outPath = resolve("dist/cyber-stats.svg");
mkdirSync(dirname(outPath), { recursive: true });

const user = await fetchStats();
const svg = buildSvg(user);
writeFileSync(outPath, svg, "utf8");
console.log(`Generated ${outPath} for @${LOGIN}`);
