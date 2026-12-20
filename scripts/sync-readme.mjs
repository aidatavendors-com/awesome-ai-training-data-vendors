import fs from 'node:fs/promises';
import path from 'node:path';

const SITE_URL = 'https://www.aidatavendors.com';
const DATA_URL = `${SITE_URL}/data.json`;

const CATEGORIES = [
  { slug: 'rlhf-post-training', name: 'RLHF & Post-Training' },
  { slug: 'physical-ai-robotics', name: 'Physical AI & Robotics' },
  { slug: 'rl-environments', name: 'RL Environments & Agents' },
  { slug: '3d-simulation-spatial', name: '3D Simulation, CAD & Spatial' },
  { slug: 'healthcare-bio-ai', name: 'Healthcare, Bio & Science' },
  { slug: 'enterprise-licensed-data', name: 'Enterprise & Licensed Data' },
  { slug: 'evals-audio-creative', name: 'Evals, Audio & Creative' },
  { slug: 'synthetic-data', name: 'Synthetic Data' },
];

const CATEGORY_SET = new Set(CATEGORIES.map((c) => c.slug));

function escapeCell(value) {
  return String(value ?? '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

function asArray(val) {
  return Array.isArray(val) ? val : [];
}

function normalizeVendor(raw) {
  const slug = String(raw.slug ?? '').trim();
  const name = String(raw.name ?? slug).trim();
  const tagline = String(raw.tagline ?? raw.summary ?? raw.briefSummary ?? raw.brief_summary ?? '').trim();
  const categories = asArray(raw.categories).map((c) => String(c).trim()).filter(Boolean);
  const coreCategory = String(
    raw.coreCategory ?? raw.core_category ?? categories[0] ?? 'other'
  ).trim();

  const publicSamples = asArray(raw.publicSamples ?? raw.public_samples);
  const samplesCount = Number.isFinite(Number(raw.samplesCount ?? raw.samples_count))
    ? Number(raw.samplesCount ?? raw.samples_count)
    : publicSamples.length;

  const compliance = asArray(raw.compliance).map((c) => String(c).trim()).filter(Boolean);
  const trustCenterUrl = raw.trustCenterUrl ?? raw.trust_center_url ?? null;
  const pricingModel = String(raw.pricingModel ?? raw.pricing_model ?? 'Quote-only').trim();
  const hasPublicPricing = Boolean(raw.hasPublicPricing ?? raw.has_public_pricing);
  const startingPriceText = raw.startingPriceText ?? raw.starting_price_text ?? null;
  const offersPaidPilot = Boolean(raw.offersPaidPilot ?? raw.offers_paid_pilot);
  const buysCompanyData = Boolean(raw.buysCompanyData ?? raw.buys_company_data);
  const lastVerifiedRaw = raw.lastVerifiedAt ?? raw.lastVerifiedAtIso ?? raw.last_verified_at ?? raw.updatedAt ?? raw.updated_at ?? null;

  const hasComplianceSignal = compliance.length > 0 || Boolean(trustCenterUrl);
  const transparencyScore =
    Number.isFinite(Number(raw.transparencyScore ?? raw.transparency_score))
      ? Number(raw.transparencyScore ?? raw.transparency_score)
      : Number(hasPublicPricing) +
        Number(samplesCount > 0) +
        Number(offersPaidPilot) +
        Number(hasComplianceSignal);

  return {
    slug,
    name,
    tagline,
    coreCategory: CATEGORY_SET.has(coreCategory)
      ? coreCategory
      : categories.find((c) => CATEGORY_SET.has(c)) ?? 'other',
    categories,
    samplesCount,
    compliance,
    hasComplianceSignal,
    pricingModel,
    hasPublicPricing,
    startingPriceText,
    offersPaidPilot,
    buysCompanyData,
    transparencyScore,
    lastVerifiedRaw,
  };
}

function extractVendorList(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.vendors)) return payload.vendors;
  if (Array.isArray(payload?.items)) return payload.items;
  if (Array.isArray(payload?.data)) return payload.data;
  return [];
}

function formatPricingCell(v) {
  if (v.hasPublicPricing) {
    return v.startingPriceText
      ? `Public (${escapeCell(v.startingPriceText)})`
      : `Public (${escapeCell(v.pricingModel)})`;
  }
  return escapeCell(v.pricingModel || 'Quote-only');
}

function formatComplianceCell(v) {
  if (v.compliance.length > 0) {
    return escapeCell(v.compliance.slice(0, 3).join(', ') + (v.compliance.length > 3 ? ` +${v.compliance.length - 3}` : ''));
  }
  return v.hasComplianceSignal ? 'Trust Center' : '—';
}

function getLatestCatalogDate(vendors) {
  let latestMs = 0;
  for (const v of vendors) {
    if (!v.lastVerifiedRaw) continue;
    const ms = Date.parse(String(v.lastVerifiedRaw));
    if (Number.isFinite(ms) && ms > latestMs) latestMs = ms;
  }
  if (!latestMs) return null;
  return new Date(latestMs).toISOString().slice(0, 10);
}

async function main() {
  const res = await fetch(DATA_URL, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'AIDataVendors-GitHub-Sync/1.0 (+https://www.aidatavendors.com)',
    },
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch ${DATA_URL}: HTTP ${res.status}`);
  }

  const payload = await res.json();
  const rawList = extractVendorList(payload);
  const vendors = rawList
    .map(normalizeVendor)
    .filter((v) => v.slug && v.name)
    .sort((a, b) => b.transparencyScore - a.transparencyScore || a.name.localeCompare(b.name));

  if (vendors.length === 0) {
    throw new Error('Fetched data.json contained 0 valid vendor records. Aborting README update.');
  }

  const total = vendors.length;
  const withSamples = vendors.filter((v) => v.samplesCount > 0).length;
  const withCompliance = vendors.filter((v) => v.hasComplianceSignal).length;
  const withPublicPricing = vendors.filter((v) => v.hasPublicPricing).length;
  const withPaidPilots = vendors.filter((v) => v.offersPaidPilot).length;
  const archiveBuyers = vendors.filter((v) => v.buysCompanyData).length;
  const latestDate = getLatestCatalogDate(vendors);

  const grouped = new Map();
  for (const cat of CATEGORIES) grouped.set(cat.slug, []);
  grouped.set('other', []);

  for (const v of vendors) {
    const bucket = grouped.get(v.coreCategory) ?? grouped.get('other');
    bucket.push(v);
  }

  const pct = (n) => `${Math.round((n / total) * 100)}%`;

  const lines = [
    '# Awesome AI Training Data Vendors',
    '',
    `> Source-verified, auto-synced index of **${total} AI training data providers** maintained by **[AIDataVendors](${SITE_URL})**.`,
    '',
    'This repository is generated automatically from our live open index ([`data.json`](https://www.aidatavendors.com/data.json) · [`data.csv`](https://www.aidatavendors.com/data.csv) · [`llms.txt`](https://www.aidatavendors.com/llms.txt)). Every vendor is evaluated against primary documentation for public pricing, No-NDA samples, paid pilots, and disclosed security compliance.',
    '',
    '## Market Transparency Snapshot',
    '',
    '| Signal | Providers | Share |',
    '|---|---:|---:|',
    `| Active Verified Vendors | **${total}** | 100% |`,
    `| No-NDA Public Samples | **${withSamples}** | ${pct(withSamples)} |`,
    `| Security / Trust Disclosures | **${withCompliance}** | ${pct(withCompliance)} |`,
    `| Paid Pilots Disclosed | **${withPaidPilots}** | ${pct(withPaidPilots)} |`,
    `| Public Pricing | **${withPublicPricing}** | ${pct(withPublicPricing)} |`,
    `| Actively License Company Archives | **${archiveBuyers}** | ${pct(archiveBuyers)} |`,
    '',
    latestDate ? `_Latest verified catalog update: **${latestDate}**._` : '',
    '',
    '## Contents',
    '',
    ...CATEGORIES.filter((c) => (grouped.get(c.slug)?.length ?? 0) > 0).map(
      (c) =>
        `- [${c.name}](#${c.slug}) (${grouped.get(c.slug).length})`
    ),
    '- [Comparisons & Guides](#comparisons--guides)',
    '- [Machine-Readable Exports & Contributing](#machine-readable-exports--contributing)',
    '',
  ];

  for (const cat of CATEGORIES) {
    const list = grouped.get(cat.slug) ?? [];
    if (list.length === 0) continue;

    lines.push(`<a id="${cat.slug}"></a>`);
    lines.push(`## ${cat.name}`);
    lines.push('');
    lines.push(
      `Browse full filterable profiles in [${cat.name} →](${SITE_URL}/categories/${cat.slug})`
    );
    lines.push('');
    lines.push('| Vendor | Focus | Samples | Pricing | Paid Pilot | Compliance |');
    lines.push('|---|---|---:|---|---|---|');

    for (const v of list) {
      const vendorLink = `[**${escapeCell(v.name)}**](${SITE_URL}/vendors/${v.slug})`;
      const samplesText = v.samplesCount > 0 ? `${v.samplesCount}` : '—';
      const pilotText = v.offersPaidPilot ? 'Yes' : 'Ask';
      lines.push(
        `| ${vendorLink} | ${escapeCell(v.tagline)} | ${samplesText} | ${formatPricingCell(v)} | ${pilotText} | ${formatComplianceCell(v)} |`
      );
    }

    lines.push('');
  }

  const otherList = grouped.get('other') ?? [];
  if (otherList.length > 0) {
    lines.push('## Other Providers');
    lines.push('');
    lines.push('| Vendor | Focus | Samples | Pricing | Paid Pilot | Compliance |');
    lines.push('|---|---|---:|---|---|---|');
    for (const v of otherList) {
      const vendorLink = `[**${escapeCell(v.name)}**](${SITE_URL}/vendors/${v.slug})`;
      lines.push(
        `| ${vendorLink} | ${escapeCell(v.tagline)} | ${v.samplesCount > 0 ? v.samplesCount : '—'} | ${formatPricingCell(v)} | ${v.offersPaidPilot ? 'Yes' : 'Ask'} | ${formatComplianceCell(v)} |`
      );
    }
    lines.push('');
  }

  lines.push('## Comparisons & Guides');
  lines.push('');
  lines.push(`- [Scale AI vs. Surge AI — Independent Breakdown](${SITE_URL}/compare/scale-ai-vs-surge-ai)`);
  lines.push(`- [Side-by-Side Vendor Comparator](${SITE_URL}/compare)`);
  lines.push(`- [Scale AI Alternatives (2026)](${SITE_URL}/guides/scale-ai-alternatives)`);
  lines.push(`- [Off-the-Shelf AI Datasets Guide](${SITE_URL}/guides/off-the-shelf-ai-datasets)`);
  lines.push('');
  lines.push('## Machine-Readable Exports & Contributing');
  lines.push('');
  lines.push(`- **Full interactive directory:** [${SITE_URL}/vendors](${SITE_URL}/vendors)`);
  lines.push(`- **JSON export:** [${SITE_URL}/data.json](${SITE_URL}/data.json)`);
  lines.push(`- **CSV export:** [${SITE_URL}/data.csv](${SITE_URL}/data.csv)`);
  lines.push(`- **LLM index:** [${SITE_URL}/llms.txt](${SITE_URL}/llms.txt)`);
  lines.push(`- **Request private buyer quotes:** [${SITE_URL}/request-quotes](${SITE_URL}/request-quotes)`);
  lines.push(`- **License proprietary company archives:** [${SITE_URL}/sell-data](${SITE_URL}/sell-data)`);
  lines.push('');
  lines.push(
    `Because \`README.md\` is auto-generated from our verified database, please submit new providers at [Submit a Vendor](${SITE_URL}/submit) or flag corrections via [Suggest an Edit](${SITE_URL}/suggest-edit) rather than editing \`README.md\` directly.`
  );
  lines.push('');

  const output = lines.filter((l) => l !== null).join('\n');
  await fs.writeFile(path.resolve(process.cwd(), 'README.md'), output, 'utf8');
  console.log(`Synced README.md with ${total} vendors.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
