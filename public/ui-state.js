/* Presentation decisions only. Entitlement and permissions remain server-owned. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MemberHubUIState = api;
})(typeof window === 'undefined' ? globalThis : window, function () {
  const days = 3 * 24 * 60 * 60 * 1000;
  const inactive = new Set(['cancelled', 'canceled', 'suspended', 'expired', 'trial_expired', 'failed']);
  function trialState(donor, now) {
    const end = Date.parse(donor.accessExpiresAt);
    return !donor.courtesyAccess && donor.status === 'trial' && Number.isFinite(end)
      ? { expired: end <= now, soon: end > now && end - now <= days }
      : { expired: false, soon: false };
  }
  function getMemberNextStep(data, now = Date.now()) {
    const donor = data.donor || {};
    const status = String(donor.status || 'pending').toLowerCase();
    const trial = trialState({ ...donor, status }, now);
    const access = Boolean(donor.courtesyAccess || status === 'active' || (status === 'trial' && !trial.expired));
    const progress = [Boolean(donor.hasPassword && donor.emailVerified), Boolean(donor.plexLinked && !donor.plexRequiresRelink), access];
    const step = (key, tone, title, copy, label, target) => ({ key, tone, title, copy, label, target, progress });
    if (!donor.emailVerified) return step('verify', 'info', 'Verify your email address', 'Open the verification email we sent. Setup shows your verification status and how to continue.', 'Review email verification', 'plex');
    if (!donor.hasPassword) return step('password', 'info', 'Finish securing your account', 'Save a password in Account so you can return to your member dashboard.', 'Set your password', 'settings');
    if (donor.plexRequiresRelink) return step('relink', 'warning', 'Reconnect your Plex account', 'Your Plex connection needs updating. Review the connection in Setup before continuing.', 'Review Plex connection', 'plex');
    if (!donor.plexLinked) return step('connect', 'info', 'Connect your Plex account', 'Link the Plex account you use for streaming to continue your access setup.', 'Connect Plex', 'plex');
    if (data.libraries && data.libraries.needsChoice) return step('libraries', 'info', 'Choose your libraries', 'Pick the libraries you want. Your invite is created as soon as you choose.', 'Choose libraries', 'libraries');
    if (trial.expired || (!donor.courtesyAccess && inactive.has(status))) return step('restore', 'warning', 'Review your access options', 'Your recorded access needs attention. Review Setup for available options, or contact Support if something looks wrong.', 'Review access', 'plex');
    if (trial.soon) return step('expiring', 'warning', 'Your trial is ending soon', 'Your trial ends within the next three days. Review the available subscription options to continue after the trial.', 'Review trial & billing', 'plex');
    if (data.paypal && data.paypal.refreshError) return step('billing', 'warning', 'Your billing update needs review', 'We could not refresh the latest billing information. Check Setup for details; contact Support if you need help.', 'Review billing status', 'plex');
    if (!access) return step('activate', 'info', 'Complete your access setup', 'Your account is connected. Review the next available step to activate access.', 'Continue setup', 'plex');
    return step('ready', 'success', donor.courtesyAccess ? 'Your complimentary access is active' : status === 'trial' ? 'Your trial is active' : 'Your membership is active', 'Open Plex to visit your library. If you have trouble streaming, Support is here to help.', 'Open Plex', 'library');
  }
  function getSubscriberAttention(donor, now = Date.now()) {
    const notes = [];
    const status = String(donor.status || 'pending').toLowerCase();
    const trial = trialState({ ...donor, status }, now);
    if (String(donor.paypalRefreshError || '').trim()) notes.push({ category: 'billing', rank: 90, label: 'Billing refresh failed' });
    if (donor.needsPlexInvite === true) notes.push({ category: 'plex', rank: 80, label: 'Plex invite needed' });
    if (trial.expired || (!donor.courtesyAccess && inactive.has(status))) notes.push({ category: 'access', rank: 70, label: 'Review access' });
    if (trial.soon) notes.push({ category: 'expiring', rank: 60, label: 'Trial ending soon' });
    if (donor.hasPassword === false || donor.emailVerified === false) notes.push({ category: 'setup', rank: 50, label: 'Setup incomplete' });
    return notes;
  }
  return { getMemberNextStep, getSubscriberAttention };
});
