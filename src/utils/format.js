'use strict';







 
function formatDuration(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));

  if (total < 60) return `${total}s`;

  const units = [
    { label: 'a', value: Math.floor(total / 31536000) }, 
    { label: 'd', value: Math.floor(total / 86400) % 365 },
    { label: 'h', value: Math.floor(total / 3600) % 24 },
    { label: 'm', value: Math.floor(total / 60) % 60 },
    { label: 's', value: total % 60 },
  ];

  const parts = [];
  for (const unit of units) {
    if (unit.value <= 0) continue;
    const label = unit.label === 's'
      ? String(unit.value).padStart(2, '0')
      : String(unit.value);
    parts.push(`${label}${unit.label}`);
    if (parts.length >= 3) break;
  }

  return parts.length ? parts.join(' ') : '0s';
}

function truncate(text, size) {
  const value = String(text || '');
  if (value.length <= size) return value;
  return `${value.slice(0, size - 1)}…`;
}

function sanitizeName(value, fallback = 'export') {
  const clean = String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return clean || fallback;
}

function isSnowflake(value) {
  return /^\d{16,22}$/.test(String(value || '').trim());
}

module.exports = {
  formatDuration,
  truncate,
  sanitizeName,
  isSnowflake,
};
