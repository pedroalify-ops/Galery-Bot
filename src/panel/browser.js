'use strict';




 
const PAGE_SIZE = 25; 

function paginate(items, page = 0, pageSize = PAGE_SIZE) {
  const safeItems = Array.isArray(items) ? items : [];
  const totalPages = Math.max(1, Math.ceil(safeItems.length / pageSize));
  const safePage = Math.max(0, Math.min(totalPages - 1, Number(page) || 0));
  const start = safePage * pageSize;
  return {
    items: safeItems.slice(start, start + pageSize),
    page: safePage,
    totalPages,
    total: safeItems.length,
    hasPrev: safePage > 0,
    hasNext: safePage < totalPages - 1,
  };
}

function filterByQuery(items, query, getFields) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return Array.isArray(items) ? items : [];
  return (Array.isArray(items) ? items : []).filter((item) => {
    const fields = getFields(item) || [];
    return fields.some((f) => String(f || '').toLowerCase().includes(q));
  });
}

module.exports = {
  PAGE_SIZE,
  paginate,
  filterByQuery,
};
