'use strict';



const { getActiveRun, listActiveRuns } = require('../runner');
const { formatDuration } = require('../utils/format');





 
function elapsed(ms) {
  return formatDuration(ms);
}







 
function describeActivity(userId) {
  const run = userId ? getActiveRun(userId) : (listActiveRuns()[0] || null);

  if (run) {
    return {
      running: true,
      label: run.label,
      status: `**${run.label}** em andamento (há ${elapsed(Date.now() - run.startedAt)})`,
    };
  }

  return { running: false, label: null, status: null };
}

module.exports = { describeActivity, elapsed };
