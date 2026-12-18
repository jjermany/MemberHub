/* Styled confirmation modal (replaces native confirm()). */
      /* Display name of the media server the admin selected (Plex or Silo). */
      function serverName() {
        const provider =
          typeof state !== 'undefined' &&
          state &&
          state.settings &&
          state.settings.mediaServer &&
          state.settings.mediaServer.provider;
        return provider === 'silo' ? 'Silo' : 'Plex';
      }
      function getBrandName() {
        return window.MemberHubBranding &&
          typeof window.MemberHubBranding.getName === 'function'
          ? window.MemberHubBranding.getName()
          : 'Member Hub';
      }

      function showConfirmModal(title, message, { confirmLabel = 'Confirm', tone = 'danger' } = {}) {
        const confirmClass = tone === 'primary' ? 'primary' : 'danger';
        return new Promise((resolve) => {
          const backdrop = document.createElement('div');
          backdrop.className = 'confirm-backdrop';
          backdrop.setAttribute('role', 'alertdialog');
          backdrop.setAttribute('aria-modal', 'true');
          backdrop.setAttribute('aria-labelledby', 'confirm-modal-title');
          backdrop.setAttribute('aria-describedby', 'confirm-modal-message');

          backdrop.innerHTML = `
            <div class="confirm-panel">
              <div class="confirm-panel-header">
                <div class="confirm-panel-icon">
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4.5c-.77-.833-2.694-.833-3.464 0L3.34 16.5c-.77.833.192 2.5 1.732 2.5z" />
                  </svg>
                </div>
                <div>
                  <h3 id="confirm-modal-title">${escapeHtml(title)}</h3>
                  <p id="confirm-modal-message">${escapeHtml(message)}</p>
                </div>
              </div>
              <div class="confirm-actions">
                <button type="button" class="secondary confirm-cancel">Cancel</button>
                <button type="button" class="${confirmClass} confirm-ok">${escapeHtml(confirmLabel)}</button>
              </div>
            </div>
          `;

          let settled = false;
          const cleanup = (result) => {
            if (settled) return;
            settled = true;
            if (window.MemberHubA11y) window.MemberHubA11y.deactivateDialog(backdrop);
            backdrop.remove();
            resolve(result);
          };

          backdrop.querySelector('.confirm-cancel').addEventListener('click', () => cleanup(false));
          backdrop.querySelector('.confirm-ok').addEventListener('click', () => cleanup(true));
          backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) cleanup(false);
          });
          backdrop.addEventListener('keydown', (e) => {
            if (window.MemberHubA11y) window.MemberHubA11y.handleDialogKeydown(e, backdrop, () => cleanup(false));
            else if (e.key === 'Escape') cleanup(false);
          });

          document.body.appendChild(backdrop);
          if (window.MemberHubA11y) window.MemberHubA11y.activateDialog(backdrop, backdrop.querySelector('.confirm-cancel'));
          else backdrop.querySelector('.confirm-cancel').focus();
        });
      }

      function showNoticeModal(title, message, options = {}) {
        return new Promise((resolve) => {
          const stateAttr =
            options && typeof options.stateAttr === 'string' ? options.stateAttr : 'info';
          const details = Array.isArray(options && options.details)
            ? options.details.filter((item) => typeof item === 'string' && item.trim())
            : [];
          const closeLabel =
            options && typeof options.closeLabel === 'string' && options.closeLabel.trim()
              ? options.closeLabel.trim()
              : 'OK';
          const backdrop = document.createElement('div');
          backdrop.className = 'confirm-backdrop';
          backdrop.setAttribute('role', 'alertdialog');
          backdrop.setAttribute('aria-modal', 'true');
          backdrop.setAttribute('aria-label', title);

          const detailsMarkup = details.length
            ? `<ul class="notice-list">${details
                .map((item) => `<li>${escapeHtml(item)}</li>`)
                .join('')}</ul>`
            : '';

          backdrop.innerHTML = `
            <div class="confirm-panel notice-panel" data-state="${escapeHtml(stateAttr)}">
              <div class="confirm-panel-header">
                <div class="confirm-panel-icon">
                  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M12 8h.01M12 12v4m0-14a10 10 0 1 0 0 20 10 10 0 0 0 0-20Z" />
                  </svg>
                </div>
                <div>
                  <h3>${escapeHtml(title)}</h3>
                  <p>${escapeHtml(message)}</p>
                </div>
              </div>
              ${detailsMarkup}
              <div class="confirm-actions">
                <button type="button" class="primary notice-close">${escapeHtml(closeLabel)}</button>
              </div>
            </div>
          `;

          let settled = false;
          const cleanup = () => {
            if (settled) return;
            settled = true;
            if (window.MemberHubA11y) window.MemberHubA11y.deactivateDialog(backdrop);
            backdrop.remove();
            resolve(true);
          };

          backdrop.querySelector('.notice-close').addEventListener('click', cleanup);
          backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) cleanup();
          });
          backdrop.addEventListener('keydown', (e) => {
            if (window.MemberHubA11y) window.MemberHubA11y.handleDialogKeydown(e, backdrop, cleanup);
            else if (e.key === 'Escape') cleanup();
            if (e.key === 'Enter') cleanup();
          });

          document.body.appendChild(backdrop);
          if (window.MemberHubA11y) window.MemberHubA11y.activateDialog(backdrop, backdrop.querySelector('.notice-close'));
          else backdrop.querySelector('.notice-close').focus();
        });
      }

      function promptTrialExtensionDays() {
        const input = window.prompt('Extend trial by how many days? Enter 1-30:');
        if (input === null) {
          return null;
        }

        const days = Number(String(input).trim());
        if (!Number.isInteger(days) || days < 1 || days > 30) {
          showDashboardToast('Enter a whole number of days from 1 to 30.', 'error');
          return null;
        }

        return days;
      }

      const loadingGate = document.getElementById('loading-gate');
      const loadingGateMessage = document.getElementById('loading-gate-message');
      const loginPageWrapper = document.getElementById('login-page-wrapper');
      const loginPanel = document.getElementById('login-panel');
      const loginTitle = loginPanel ? loginPanel.querySelector('.login-brand h2') : null;
      const loginForm = document.getElementById('login-form');
      const adminSetupForm = document.getElementById('admin-setup-form');
      const adminSetupUsernameInput = document.getElementById('setup-username');
      const adminSetupPasswordInput = document.getElementById('setup-password');
      const adminSetupConfirmPasswordInput = document.getElementById('setup-confirm-password');
      const adminSetupSubmitButton = document.getElementById('admin-setup-submit');
      const loginUsernameInput = document.getElementById('username');
      const loginPasswordInput = document.getElementById('password');
      const loginTotpForm = document.getElementById('login-totp-form');
      const loginTotpCodeInput = document.getElementById('login-totp-code');
      const loginTotpSubmitButton = document.getElementById('login-totp-submit');
      const loginTotpCancelButton = document.getElementById('login-totp-cancel');
      const loginSubmitButton = document.getElementById('login-submit');
      const loginHelp = document.getElementById('login-help');
      const togglePasswordVisibilityButton = document.getElementById('toggle-password-visibility');
      const dashboard = document.getElementById('dashboard');
      const logoutButton = document.getElementById('logout-button');
      const statusMessage = document.getElementById('status-message');
      const dashboardToast = document.getElementById('dashboard-toast');
      const adminAccountPanel = document.getElementById('admin-account-panel');
      const adminCredentialsForm = document.getElementById('admin-credentials-form');
      const adminTwoFactorForm = document.getElementById('admin-two-factor-form');
      const adminAccountDescription = document.getElementById('admin-account-description');
      const adminTwoFactorDescription = document.getElementById('admin-two-factor-description');
      const adminTwoFactorSetupPanel = document.getElementById('admin-two-factor-setup-panel');
      const adminTwoFactorQr = document.getElementById('admin-two-factor-qr');
      const adminTwoFactorManualKey = document.getElementById('admin-two-factor-manual-key');
      const adminTwoFactorCode = document.getElementById('admin-two-factor-code');
      const adminTwoFactorStartButton = document.getElementById('admin-two-factor-start');
      const adminTwoFactorVerifyButton = document.getElementById('admin-two-factor-verify');
      const adminTwoFactorDisableButton = document.getElementById('admin-two-factor-disable');
      const subscribersTable = document.querySelector('#subscribers-table tbody');
      const plexStatusNote = document.getElementById('plex-status-note');

      // Master-detail donors layout elements
      const donorsList = document.getElementById('donors-list');
      const donorDetail = document.getElementById('donor-detail');
      const donorDetailModal = document.getElementById('donor-detail-modal');
      const donorDetailClose = document.getElementById('donor-detail-close');
      const donorDetailBackdrop = document.getElementById('donor-detail-backdrop');
      const donorsEmptyState = document.getElementById('donors-empty-state');
      const donorsSearchInput = document.getElementById('donors-search');
      const donorsFilterTabs = document.querySelectorAll('.donors-filter-tab');
      const donorsStatusFilter = document.getElementById('donors-status-filter');
      const donorsAccessFilter = document.getElementById('donors-access-filter');
      const donorsSort = document.getElementById('donors-sort');
      const donorsReviewFilter = document.getElementById('donors-review-filter');
      const donorsClearFilters = document.getElementById('donors-clear-filters');
      const detailPlaceholder = document.getElementById('subscriber-detail-placeholder');
      const detailDesktop = window.matchMedia('(min-width: 1280px)');
      const subscriberPageSummary = document.getElementById('subscriber-page-summary');
      const subscriberPageNumber = document.getElementById('subscriber-page-number');
      const subscriberPageSize = document.getElementById('subscriber-page-size');
      const subscriberPageInput = document.getElementById('subscriber-page-input');
      const subscriberPageTotal = document.getElementById('subscriber-page-total');
      const subscriberPageButtons = document.querySelectorAll('[data-subscriber-page]');
      const donorsLayout = document.querySelector('.donors-layout');

      // Donor detail elements
      const donorDetailName = document.getElementById('donor-detail-name');
      const donorDetailStatus = document.getElementById('donor-detail-status');
      const donorDetailEmail = document.getElementById('donor-detail-email');
      const donorDetailSubId = document.getElementById('donor-detail-sub-id');
      const donorDetailLastPayment = document.getElementById('donor-detail-last-payment');
      const donorDetailAmount = document.getElementById('donor-detail-amount');
      const donorDetailInvite = document.getElementById('donor-detail-invite');
      const donorDetailError = document.getElementById('donor-detail-error');
      const donorDetailErrorSection = document.getElementById('donor-detail-error-section');
      const donorDetailActions = document.getElementById('donor-detail-actions');

      // Donor state
      let selectedDonorId = null;
      const libraryCatalogs = {
        plex: createLibraryCatalogEntry(),
        silo: createLibraryCatalogEntry(),
      };
      let donorLibrariesState = createDonorLibrariesState(null);
      const LIBRARY_CATALOG_STALE_MS = 60 * 1000;
      const LIBRARY_SAVED_FEEDBACK_MS = 2500;
      // Set once the catalog code below has run (the view can be restored earlier).
      let libraryCatalogReady = false;
      let currentFilter = 'all';
      let currentAccessFilter = 'all';
      let currentSort = 'updated-desc';
      let currentReviewFilter = 'all';
      let searchQuery = '';
      let currentDonorPage = 1;
      let donorsPerPage = 15;

      const shareLinksPanel = document.getElementById('share-links-panel');
      const shareLinksTable = document.getElementById('share-links-list');
      const activeLinksCount = document.getElementById('active-links-count');
      const eventsList = document.getElementById('events-list');
      const refreshButton = document.getElementById('refresh-button');
      const settingsPanel = document.getElementById('settings-panel');
      const settingsForms = Array.from(
        document.querySelectorAll('.settings-form[data-group]')
      );

      function markSettingsFormDirty(form) {
        if (!form || !form.dataset) {
          return;
        }
        form.dataset.dirty = 'true';
      }

      function clearSettingsFormDirtyFlags() {
        settingsForms.forEach((form) => {
          if (form && form.dataset) {
            delete form.dataset.dirty;
          }
        });
      }

      function anySettingsFormDirty() {
        return settingsForms.some(
          (form) => form && form.dataset && form.dataset.dirty === 'true'
        );
      }
      const paypalPlanSection = document.getElementById('paypal-plan-management');
      const paypalPlanBody = document.getElementById('paypal-plan-body');
      const paypalPlanManageLink = document.getElementById('paypal-plan-manage-link');
      const announcementSettingsPanel = document.getElementById(
        'announcement-settings-panel'
      );
      const announcementsForm = announcementSettingsPanel
        ? announcementSettingsPanel.querySelector(
            '.settings-form[data-group="announcements"]'
          )
        : null;
      const announcementPreview = announcementSettingsPanel
        ? announcementSettingsPanel.querySelector('[data-announcement-preview]')
        : null;
      const announcementPreviewBanner = announcementSettingsPanel
        ? announcementSettingsPanel.querySelector('[data-announcement-banner]')
        : null;
      const announcementPreviewEmpty = announcementSettingsPanel
        ? announcementSettingsPanel.querySelector('[data-announcement-preview-empty]')
        : null;
      const announcementPreviewTitle = announcementSettingsPanel
        ? announcementSettingsPanel.querySelector('[data-announcement-title]')
        : null;
      const announcementPreviewBody = announcementSettingsPanel
        ? announcementSettingsPanel.querySelector('[data-announcement-body]')
        : null;
      const announcementPreviewChip = announcementSettingsPanel
        ? announcementSettingsPanel.querySelector('[data-announcement-chip]')
        : null;
      const announcementPreviewCta = announcementSettingsPanel
        ? announcementSettingsPanel.querySelector('[data-announcement-cta]')
        : null;
      const announcementPreviewDismiss = announcementSettingsPanel
        ? announcementSettingsPanel.querySelector('[data-announcement-dismiss]')
        : null;
      const announcementEmailButton = announcementSettingsPanel
        ? announcementSettingsPanel.querySelector('[data-announcement-email-send]')
        : null;
      const prospectShareOpen = document.getElementById('prospect-share-open');
      const prospectShareModal = document.getElementById('prospect-share-modal');
      const prospectShareClose = document.getElementById('prospect-share-close');
      const prospectShareForm = document.getElementById('prospect-share-form');
      const prospectShareResult = document.getElementById('prospect-share-result');
      const prospectShareSummary = document.getElementById('prospect-share-summary');
      const prospectShareUrl = document.getElementById('prospect-share-url');
      const prospectShareNote = document.getElementById('prospect-share-note');
      const prospectShareCopy = document.getElementById('prospect-share-copy');
      const prospectShareRegenerate = document.getElementById('prospect-share-regenerate');
      const prospectShareReset = document.getElementById('prospect-share-reset');
      const plexImportOpen = document.getElementById('plex-import-open');
      const plexImportModal = document.getElementById('plex-import-modal');
      const plexImportClose = document.getElementById('plex-import-close');
      const plexImportForm = document.getElementById('plex-import-form');
      const plexImportList = document.getElementById('plex-import-list');
      const plexImportStatus = document.getElementById('plex-import-status');
      const plexImportRefresh = document.getElementById('plex-import-refresh');
      const plexImportSubmit = document.getElementById('plex-import-submit');
      const plexImportResults = document.getElementById('plex-import-results');
      const plexImportSendEmail = document.getElementById('plex-import-send-email');
      const themeToggleButton = document.getElementById('theme-toggle');
      const themeMeta = document.querySelector('meta[name="theme-color"]');
      const rootElement = document.documentElement;
      const THEME_STORAGE_KEY = 'memberHubTheme';
      const dashboardLegend = document.querySelector('[data-dashboard-legend]');
      const dashboardLegendButtons = dashboardLegend
        ? Array.from(dashboardLegend.querySelectorAll('[data-dashboard-target]'))
        : [];
      const supportPanel = document.getElementById('support-panel');
      const supportRequestList = document.getElementById('support-request-list');
      const supportConversation = document.getElementById('support-conversation');
      const supportRequestSubject = document.getElementById('support-request-subject');
      const supportRequestStatus = document.getElementById('support-request-status');
      const supportRequestMeta = document.getElementById('support-request-meta');
      const supportMessageThread = document.getElementById('support-message-thread');
      const supportIncludeResolved = document.getElementById('support-include-resolved');
      const supportRefreshButton = document.getElementById('support-refresh');
      const supportReplyForm = document.getElementById('support-reply-admin-form');
      const supportReplySubmit = supportReplyForm
        ? supportReplyForm.querySelector('button[type="submit"]')
        : null;
      const supportReplyTextarea = document.getElementById('support-reply-admin');
      const supportReplyStatus = document.getElementById('support-reply-admin-status');
      const supportMarkResolvedButton = document.getElementById('support-mark-resolved');
      const supportReopenButton = document.getElementById('support-reopen');
      const supportDeleteButton = document.getElementById('support-delete-thread');
      const supportError = document.getElementById('support-error');
      const supportSearch = document.getElementById('support-search');
      const supportDrafts = new Map();
      let supportQuery = '';
      let activityQuery = '';
      let activityTone = 'all';
      let activityLimit = 20;
      let dashboardLoadError = '';
      const integrationTab = document.getElementById('dashboard-tab-integration');
      const adminSetupChecklist = document.getElementById('admin-setup-checklist');
      const setupCheckAppState = document.getElementById('setup-check-app-state');
      const setupCheckEmailState = document.getElementById('setup-check-email-state');
      const setupCheckPaypalState = document.getElementById('setup-check-paypal-state');
      const setupCheckPlexState = document.getElementById('setup-check-plex-state');
      const setupCheckTwoFactorState = document.getElementById(
        'setup-check-two-factor-state'
      );
      const systemHealthOverallState = document.getElementById(
        'system-health-overall-state'
      );
      const systemHealthReadyCount = document.getElementById(
        'system-health-ready-count'
      );
      const systemHealthProgress = document.querySelector(
        '.system-health-progress'
      );
      const systemHealthProgressFill = document.getElementById(
        'system-health-progress-fill'
      );
      const systemHealthToggle = document.getElementById('system-health-toggle');
      const systemHealthDetails = document.getElementById('system-health-details');
      // userSet: the admin opened or closed the checklist themselves, so
      // renders stop expanding it automatically.
      const systemHealthDisclosure = { expanded: false, userSet: false };
      const serviceSummaryAppState = document.getElementById('service-summary-app-state');
      const serviceSummaryAppCopy = document.getElementById('service-summary-app-copy');
      const serviceSummaryPaypalState = document.getElementById('service-summary-paypal-state');
      const serviceSummaryPaypalCopy = document.getElementById('service-summary-paypal-copy');
      const serviceSummarySmtpState = document.getElementById('service-summary-smtp-state');
      const serviceSummarySmtpCopy = document.getElementById('service-summary-smtp-copy');
      const serviceSummaryPlexState = document.getElementById('service-summary-plex-state');
      const serviceSummaryPlexCopy = document.getElementById('service-summary-plex-copy');
      const dashboardViewContainers = Array.from(
        document.querySelectorAll('[data-dashboard-view]')
      );
      const DASHBOARD_VIEW_STORAGE_KEY = 'memberHubDashboardView';
      const DASHBOARD_VIEW_HASH_PREFIX = 'view-';
      const DASHBOARD_VIEW_DEFAULT = 'overview';
      const DASHBOARD_VIEW_ORDER = [
        'overview',
        'donors',
        'integration',
        'notifications',
        'support',
        'logs',
        'account',
      ];
      const DASHBOARD_VIEW_SET = new Set(DASHBOARD_VIEW_ORDER);

      if (prospectShareCopy) {
        prospectShareCopy.disabled = true;
      }
      if (prospectShareRegenerate) {
        prospectShareRegenerate.disabled = true;
      }

      let csrfToken = null;
      const SESSION_TOKEN_QUERY_PARAM = 'session';
      let sessionToken = null;
      let loginRateLimitedUntil = null; // Timestamp when rate limit cooldown expires

      let openSubscriberActionMenu = null;
      let lastProspectShareTrigger = null;

      let activeDashboardView = DASHBOARD_VIEW_DEFAULT;

      function hasNonEmptyValue(value) {
        return value !== undefined && value !== null && String(value).trim() !== '';
      }

      function normalizeDashboardView(view) {
        if (!view) {
          return null;
        }
        const normalized = String(view).trim().toLowerCase();
        return DASHBOARD_VIEW_SET.has(normalized) ? normalized : null;
      }

      function getStoredDashboardView() {
        try {
          return normalizeDashboardView(
            localStorage.getItem(DASHBOARD_VIEW_STORAGE_KEY)
          );
        } catch (err) {
          return null;
        }
      }

      function storeDashboardView(view) {
        try {
          if (!normalizeDashboardView(view)) {
            localStorage.removeItem(DASHBOARD_VIEW_STORAGE_KEY);
            return;
          }
          localStorage.setItem(DASHBOARD_VIEW_STORAGE_KEY, view);
        } catch (err) {
          /* noop */
        }
      }

      function parseDashboardViewFromHash() {
        const hash = window.location.hash ? window.location.hash.slice(1) : '';
        if (!hash) {
          return null;
        }
        if (hash.startsWith(DASHBOARD_VIEW_HASH_PREFIX)) {
          const candidate = hash.slice(DASHBOARD_VIEW_HASH_PREFIX.length);
          return normalizeDashboardView(candidate);
        }
        return null;
      }

      function updateDashboardViewHash(view) {
        const normalized = normalizeDashboardView(view);
        try {
          const url = new URL(window.location.href);
          const nextHash = normalized
            ? `#${DASHBOARD_VIEW_HASH_PREFIX}${normalized}`
            : '';
          window.history.replaceState(
            {},
            '',
            `${url.pathname}${url.search}${nextHash}`
          );
        } catch (err) {
          if (normalized) {
            window.location.hash = `${DASHBOARD_VIEW_HASH_PREFIX}${normalized}`;
          } else {
            window.location.hash = '';
          }
        }
      }

      function applyActiveDashboardView() {
        dashboardViewContainers.forEach((container) => {
          const viewName = container.getAttribute('data-dashboard-view');
          const isActive = viewName === activeDashboardView;
          container.hidden = !isActive;
          if (isActive) {
            container.removeAttribute('aria-hidden');
          } else {
            container.setAttribute('aria-hidden', 'true');
          }
          container.classList.toggle('is-active', isActive);
        });

        dashboardLegendButtons.forEach((button) => {
          const target = button.getAttribute('data-dashboard-target');
          const isActive = target === activeDashboardView;
          button.setAttribute('aria-selected', isActive ? 'true' : 'false');
          button.setAttribute('tabindex', isActive ? '0' : '-1');
          button.classList.toggle('is-active', isActive);
        });
      }

      function setActiveDashboardView(view, options = {}) {
        const normalized = normalizeDashboardView(view) || DASHBOARD_VIEW_DEFAULT;
        const {
          persist = true,
          updateHash = true,
          force = false,
        } = options;

        if (!force && normalized === activeDashboardView) {
          return;
        }

        if (activeDashboardView === 'donors' && normalized !== 'donors') {
          closeDonorDetailModal();
        }
        activeDashboardView = normalized;
        applyActiveDashboardView();

        if (activeDashboardView === 'integration') {
          maybeLoadVisibleLibraryCatalogs({ maxAgeMs: LIBRARY_CATALOG_STALE_MS });
        }

        if (activeDashboardView === 'support' && state.authenticated) {
          loadSupportRequests({ silent: true });
        }

        if (persist) {
          storeDashboardView(normalized);
        }

        if (updateHash) {
          updateDashboardViewHash(normalized);
        }
      }

      if (dashboardLegendButtons.length > 0) {
        const focusDashboardTabByIndex = (index) => {
          const button = dashboardLegendButtons[index];
          if (!button) {
            return;
          }
          button.focus();
          const target = button.getAttribute('data-dashboard-target');
          setActiveDashboardView(target);
        };

        dashboardLegendButtons.forEach((button) => {
          button.addEventListener('click', () => {
            const target = button.getAttribute('data-dashboard-target');
            setActiveDashboardView(target);
          });
        });

        if (dashboardLegend) {
          dashboardLegend.addEventListener('keydown', (event) => {
            const { key } = event;
            if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) {
              return;
            }
            event.preventDefault();
            const activeElement = document.activeElement;
            let currentIndex = dashboardLegendButtons.indexOf(activeElement);
            if (currentIndex === -1) {
              currentIndex = dashboardLegendButtons.findIndex((button) =>
                button.getAttribute('data-dashboard-target') ===
                activeDashboardView
              );
            }
            if (key === 'Home') {
              focusDashboardTabByIndex(0);
              return;
            }
            if (key === 'End') {
              focusDashboardTabByIndex(dashboardLegendButtons.length - 1);
              return;
            }
            if (key === 'ArrowLeft' || key === 'ArrowUp') {
              const previousIndex =
                currentIndex <= 0
                  ? dashboardLegendButtons.length - 1
                  : currentIndex - 1;
              focusDashboardTabByIndex(previousIndex);
            } else if (key === 'ArrowRight' || key === 'ArrowDown') {
              const nextIndex = (currentIndex + 1) % dashboardLegendButtons.length;
              focusDashboardTabByIndex(nextIndex);
            }
          });
        }
      }

      if (adminSetupChecklist) {
        adminSetupChecklist.addEventListener('click', (event) => {
          const openButton = event.target.closest('[data-health-open]');
          const testButton = event.target.closest('[data-health-test]');
          const group = openButton
            ? openButton.dataset.healthOpen
            : testButton
            ? testButton.dataset.healthTest
            : '';
          if (!group) {
            return;
          }

          if (group === 'two-factor') {
            setActiveDashboardView('account');
            const securityPanel = document.getElementById(
              'admin-two-factor-form'
            );
            if (securityPanel) {
              window.requestAnimationFrame(() =>
                securityPanel.scrollIntoView({
                  behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
                  block: 'start',
                })
              );
            }
            return;
          }

          setActiveDashboardView('integration');
          const form = document.getElementById(`integration-${group}`);
          if (!form) {
            return;
          }
          window.requestAnimationFrame(() => {
            form.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
            if (testButton) {
              const formTestButton = form.querySelector(
                "button[data-action='test']"
              );
              if (formTestButton && !formTestButton.disabled) {
                formTestButton.click();
              }
            }
          });
        });
      }

      const hashDashboardView = parseDashboardViewFromHash();
      const initialDashboardView = hashDashboardView || DASHBOARD_VIEW_DEFAULT;
      setActiveDashboardView(initialDashboardView, {
        persist: true,
        updateHash: false,
        force: true,
      });

      window.addEventListener('hashchange', () => {
        const nextViewFromHash = parseDashboardViewFromHash();
        if (nextViewFromHash) {
          setActiveDashboardView(nextViewFromHash, { updateHash: false });
        } else {
          setActiveDashboardView(DASHBOARD_VIEW_DEFAULT, { updateHash: false });
        }
      });

      function closeSubscriberActionMenu(menu, options = {}) {
        const targetMenu = menu || openSubscriberActionMenu;
        if (!targetMenu) {
          return;
        }
        const { focusToggle = false } = options;
        targetMenu.classList.remove('open');
        const panel = targetMenu.querySelector('.action-menu-panel');
        if (panel) {
          panel.hidden = true;
          panel.setAttribute('aria-hidden', 'true');
        }
        const toggle = targetMenu.querySelector('[data-menu-toggle]');
        if (toggle) {
          toggle.setAttribute('aria-expanded', 'false');
          if (focusToggle) {
            toggle.focus();
          }
        }
        if (openSubscriberActionMenu === targetMenu) {
          openSubscriberActionMenu = null;
        }
      }

      function openSubscriberActionMenuFor(menu) {
        if (!menu) {
          return;
        }
        if (openSubscriberActionMenu && openSubscriberActionMenu !== menu) {
          closeSubscriberActionMenu(openSubscriberActionMenu);
        }
        menu.classList.add('open');
        const panel = menu.querySelector('.action-menu-panel');
        if (panel) {
          panel.hidden = false;
          panel.setAttribute('aria-hidden', 'false');
        }
        const toggle = menu.querySelector('[data-menu-toggle]');
        if (toggle) {
          toggle.setAttribute('aria-expanded', 'true');
        }

        // Detect if menu should open upward to avoid viewport overflow
        window.requestAnimationFrame(() => {
          const toggleRect = toggle ? toggle.getBoundingClientRect() : menu.getBoundingClientRect();
          const panelHeight = panel ? panel.offsetHeight : 300; // Estimate if not yet rendered
          const spaceBelow = window.innerHeight - toggleRect.bottom;
          const spaceAbove = toggleRect.top;

          // Open upward if not enough space below and more space above
          if (spaceBelow < panelHeight + 20 && spaceAbove > spaceBelow) {
            menu.classList.add('open-upward');
          } else {
            menu.classList.remove('open-upward');
          }
        });

        openSubscriberActionMenu = menu;
        window.requestAnimationFrame(() => {
          const firstItem = menu.querySelector(
            '.action-menu-panel button[data-action]:not(:disabled)'
          );
          if (firstItem) {
            firstItem.focus();
          }
        });
      }

      function toggleSubscriberActionMenu(menu) {
        if (!menu) {
          return;
        }
        if (menu.classList.contains('open')) {
          closeSubscriberActionMenu(menu, { focusToggle: true });
        } else {
          openSubscriberActionMenuFor(menu);
        }
      }

      function normalizeSessionToken(token) {
        if (typeof token !== 'string') {
          return null;
        }
        const trimmed = token.trim();
        return trimmed ? trimmed : null;
      }

      function applySessionTokenToUrl(token) {
        try {
          const url = new URL(window.location.href);
          if (token) {
            url.searchParams.set(SESSION_TOKEN_QUERY_PARAM, token);
          } else {
            url.searchParams.delete(SESSION_TOKEN_QUERY_PARAM);
          }
          const nextUrl = `${url.pathname}${url.search}${url.hash}`;
          window.history.replaceState({}, '', nextUrl);
        } catch (err) {
          // Ignore URL update errors.
        }
      }

      function setSessionToken(token) {
        const normalized = normalizeSessionToken(token);
        if (normalized === sessionToken) {
          return;
        }
        sessionToken = normalized;
        applySessionTokenToUrl(sessionToken);
      }

      (function initializeSessionTokenFromUrl() {
        try {
          const url = new URL(window.location.href);
          const existing = url.searchParams.get(SESSION_TOKEN_QUERY_PARAM);
          if (existing) {
            setSessionToken(existing);
          }
        } catch (err) {
          sessionToken = null;
        }
      })();

      function withSessionToken(path) {
        if (!sessionToken) {
          return path;
        }
        try {
          const url = new URL(path, window.location.origin);
          url.searchParams.set(SESSION_TOKEN_QUERY_PARAM, sessionToken);
          return url.toString();
        } catch (err) {
          return path;
        }
      }

      function updateSessionTokenFromResponse(data) {
        if (!data || typeof data !== 'object') {
          return;
        }
        if (Object.prototype.hasOwnProperty.call(data, 'sessionToken')) {
          setSessionToken(data.sessionToken);
        }
      }

      let state = {
        authenticated: false,
        twoFactorPending: false,
        workspaceLoading: false,
        workspaceLoadingMessage: '',
        donors: [],
        shareLinks: [],
        events: [],
        prospectShare: null,
        settings: null,
        paypalPlan: null,
        paypalProduct: null,
        paypalPlanError: '',
        paypalPlanManageUrl: '',
        paypalPlanLoading: false,
        adminUsername: 'admin',
        adminTwoFactor: null,
        adminOnboarding: null,
        pendingTwoFactorSetup: null,
        timezone: null,
        plex: null,
        support: {
          threads: [],
          activeThreadId: null,
          includeResolved: false,
          error: '',
          loaded: false,
        },
      };
      function setLoginStatus(message = '', stateAttr = '') {
        if (!statusMessage) {
          return;
        }
        statusMessage.textContent = message;
        statusMessage.classList.remove('error', 'success');
        if (stateAttr) {
          statusMessage.classList.add(stateAttr);
        }
      }

      const AUTO_REFRESH_INTERVAL_MS = 2 * 60 * 1000;
      let autoRefreshTimerId = null;
      let dashboardDataPromise = null;
      let isSessionExpiring = false;
      let initialSessionValidationPending = true;

      const statusClearTimers = new WeakMap();
      let toastTimerId = null;

      function stopDashboardAutoRefresh() {
        if (autoRefreshTimerId) {
          window.clearInterval(autoRefreshTimerId);
          autoRefreshTimerId = null;
        }
      }

      let lastAutoRefreshAt = Date.now();
      let autoRefreshMissedWhileHidden = false;

      async function autoRefreshDashboardData() {
        if (!state.authenticated) {
          stopDashboardAutoRefresh();
          return;
        }
        // Background tabs should not keep polling PayPal and the media server.
        if (document.hidden) {
          autoRefreshMissedWhileHidden = true;
          return;
        }
        try {
          lastAutoRefreshAt = Date.now();
          await loadDashboardData();
        } catch (err) {
          console.error('Automatic dashboard refresh failed', err);
        }
      }

      document.addEventListener('visibilitychange', () => {
        if (
          !document.hidden &&
          autoRefreshMissedWhileHidden &&
          autoRefreshTimerId &&
          Date.now() - lastAutoRefreshAt >= AUTO_REFRESH_INTERVAL_MS
        ) {
          autoRefreshMissedWhileHidden = false;
          autoRefreshDashboardData();
        }
      });

      function startDashboardAutoRefresh() {
        stopDashboardAutoRefresh();
        autoRefreshTimerId = window.setInterval(
          autoRefreshDashboardData,
          AUTO_REFRESH_INTERVAL_MS
        );
      }

      function setWorkspaceLoading(isLoading, message = '') {
        state.workspaceLoading = Boolean(isLoading);
        state.workspaceLoadingMessage = isLoading
          ? message || 'Loading the admin workspace...'
          : '';
      }

      async function enterAdminWorkspace() {
        setWorkspaceLoading(
          true,
          'Signing you in and loading the admin workspace...'
        );
        render();
        try {
          await loadDashboardData();
          if (state.authenticated) {
            startDashboardAutoRefresh();
          }
        } finally {
          setWorkspaceLoading(false);
          render();
        }
      }

      function storeThemePreference(theme) {
        try {
          localStorage.setItem(THEME_STORAGE_KEY, theme);
        } catch (err) {
          /* noop */
        }
      }

      function applyTheme(theme, persist = true) {
        const normalized = theme === 'dark' ? 'dark' : 'light';
        rootElement.dataset.theme = normalized;
        if (persist) {
          storeThemePreference(normalized);
        }
        if (themeMeta) {
          themeMeta.setAttribute('content', normalized === 'dark' ? '#0f172a' : '#f8fafc');
        }
        if (themeToggleButton) {
          themeToggleButton.setAttribute('aria-pressed', normalized === 'dark' ? 'true' : 'false');
        }
      }

      applyTheme(rootElement.dataset.theme || 'light', false);

      // Signed in, the theme toggle sits in the workspace header beside Log
      // out so both stay aligned and scroll together. Signed out, it returns
      // to its fixed corner position over the login screen.
      function placeThemeToggle(inHeader) {
        if (!themeToggleButton) return;
        const headerActions = document.querySelector('header .header-actions');
        const container = document.querySelector('.container');
        if (inHeader && headerActions) {
          if (themeToggleButton.parentElement !== headerActions) headerActions.prepend(themeToggleButton);
        } else if (container && themeToggleButton.parentElement !== container) {
          container.prepend(themeToggleButton);
        }
        themeToggleButton.classList.toggle('in-header', Boolean(inHeader && headerActions));
      }

      if (themeToggleButton) {
        themeToggleButton.addEventListener('click', () => {
          const nextTheme = rootElement.dataset.theme === 'dark' ? 'light' : 'dark';
          applyTheme(nextTheme);
        });
      }

      /* Only http(s) and relative URLs may become links; anything else is inert. */
      function safeHref(value) {
        const raw = value == null ? '' : String(value).trim();
        if (!raw) {
          return '#';
        }
        try {
          const parsed = new URL(raw, window.location.origin);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return '#';
          }
        } catch (err) {
          return '#';
        }
        return escapeHtml(raw);
      }

      function escapeHtml(value) {
        return String(value)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }

      function formatDateTime(value) {
        if (!value) {
          return 'Not available';
        }

        let date;
        if (typeof value === 'string') {
          const trimmed = value.trim();
          if (!trimmed) {
            return 'Not available';
          }

          const sqliteMatch = trimmed.match(
            /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/
          );
          if (sqliteMatch) {
            const [, year, month, day, hour, minute, second] = sqliteMatch;
            date = new Date(
              Date.UTC(
                Number(year),
                Number(month) - 1,
                Number(day),
                Number(hour),
                Number(minute),
                Number(second)
              )
            );
          } else {
            date = new Date(trimmed);
          }
        } else {
          date = new Date(value);
        }

        if (Number.isNaN(date.getTime())) {
          return String(value);
        }

        let timezone = typeof state.timezone === 'string' ? state.timezone.trim() : '';
        if (!timezone && typeof Intl !== 'undefined') {
          try {
            const resolved = Intl.DateTimeFormat().resolvedOptions();
            timezone = resolved && typeof resolved.timeZone === 'string'
              ? resolved.timeZone
              : '';
          } catch (err) {
            timezone = '';
          }
        }

        if (timezone) {
          try {
            return date.toLocaleString(undefined, { timeZone: timezone });
          } catch (err) {
            /* noop */
          }
        }

        return date.toLocaleString();
      }

      function formatTrialCountdown(accessExpiresAt) {
        if (!accessExpiresAt) {
          return null;
        }

        const expires = new Date(accessExpiresAt);
        if (Number.isNaN(expires.getTime())) {
          return null;
        }

        const now = new Date();
        const diffMs = expires.getTime() - now.getTime();
        const expired = diffMs <= 0;
        const clampedDiff = Math.max(diffMs, 0);
        const days = Math.floor(clampedDiff / (1000 * 60 * 60 * 24));
        const hours = Math.floor(
          (clampedDiff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60)
        );
        const minutes = Math.floor((clampedDiff % (1000 * 60 * 60)) / (1000 * 60));

        let remainingShort;
        if (expired) {
          remainingShort = 'Expired';
        } else if (days > 0) {
          remainingShort = `${days}d ${hours}h`;
        } else if (hours > 0) {
          remainingShort = `${hours}h ${minutes}m`;
        } else {
          remainingShort = `${minutes}m`;
        }

        const expiresOn = formatDateTime(expires);
        const label = expired ? 'Trial expired' : `${remainingShort} left`;

        return { remainingShort, expiresOn, expired, label };
      }

      function getPublicBaseUrl() {
        if (!state.settings || !state.settings.app) {
          return '';
        }
        const raw = state.settings.app.publicBaseUrl;
        if (!raw) {
          return '';
        }
        return String(raw).trim().replace(/\/+$/, '');
      }

      function buildShareUrl(link) {
        if (!link || typeof link !== 'object') {
          return '';
        }
        if (link.url) {
          return String(link.url);
        }
        if (link.token) {
          const configuredBase = getPublicBaseUrl();
          const origin = configuredBase || window.location.origin.replace(/\/$/, '');
          return `${origin}/share/${link.token}`;
        }
        return '';
      }

      function toTitleCase(value) {
        const normalized = String(value || '').replace(/_/g, ' ').trim();
        if (!normalized) {
          return 'Unknown';
        }
        return normalized.replace(/\b\w/g, (char) => char.toUpperCase());
      }

      function formatPlanFrequency(frequency) {
        if (!frequency || typeof frequency !== 'object') {
          return '';
        }
        const count = Number(frequency.interval_count || frequency.intervalCount || 0);
        const unitRaw = frequency.interval_unit || frequency.intervalUnit;
        const unit = unitRaw ? String(unitRaw).toLowerCase() : '';
        if (!unit) {
          return count > 0 ? `${count}` : '';
        }
        if (!Number.isFinite(count) || count <= 0) {
          return unit;
        }
        const plural = count === 1 ? unit : `${unit}s`;
        return `${count} ${plural}`;
      }

      function buildPaypalPlanDetails(plan, product) {
        if (!plan || typeof plan !== 'object') {
          return '<p class="plan-error">Unable to display PayPal plan details.</p>';
        }

        const planId = plan.id || '';
        const statusLabel = toTitleCase(plan.status || 'unknown');
        const billingCycles = Array.isArray(plan.billing_cycles)
          ? plan.billing_cycles
          : [];
        const regularCycle =
          billingCycles.find((cycle) => cycle && cycle.tenure_type === 'REGULAR') ||
          billingCycles[0];

        let priceLabel = 'Unknown';
        if (
          regularCycle &&
          regularCycle.pricing_scheme &&
          regularCycle.pricing_scheme.fixed_price &&
          regularCycle.pricing_scheme.fixed_price.value != null
        ) {
          const fixed = regularCycle.pricing_scheme.fixed_price;
          const value = String(fixed.value);
          const currency = fixed.currency_code || '';
          priceLabel = `${value} ${currency}`.trim();
        }

        const frequencyLabel = formatPlanFrequency(regularCycle && regularCycle.frequency);
        const cycleLabel =
          priceLabel !== 'Unknown' && frequencyLabel
            ? `${priceLabel} every ${frequencyLabel}`
            : priceLabel !== 'Unknown'
              ? priceLabel
              : frequencyLabel || 'Unknown';

        let productLabel = 'Unknown';
        if (product && (product.name || product.id)) {
          if (product.name && (plan.product_id || product.id)) {
            const idLabel = plan.product_id || product.id;
            productLabel = `${escapeHtml(product.name)} (${escapeHtml(idLabel)})`;
          } else {
            productLabel = escapeHtml(product.name || product.id);
          }
        } else if (plan.product_id) {
          productLabel = escapeHtml(plan.product_id);
        }

        const createdAt = formatDateTime(plan.create_time);
        const updatedAt = formatDateTime(plan.update_time);

        return `
          <dl class="plan-details">
            <div>
              <dt>Plan ID</dt>
              <dd>${escapeHtml(planId)}</dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>${escapeHtml(statusLabel)}</dd>
            </div>
            <div>
              <dt>Billing cycle</dt>
              <dd>${escapeHtml(cycleLabel)}</dd>
            </div>
            <div>
              <dt>Product</dt>
              <dd>${productLabel}</dd>
            </div>
            <div>
              <dt>Created</dt>
              <dd>${escapeHtml(createdAt)}</dd>
            </div>
            <div>
              <dt>Last updated</dt>
              <dd>${escapeHtml(updatedAt)}</dd>
            </div>
          </dl>
        `;
      }

      async function refreshAdminSession() {
        const response = await fetch(withSessionToken('/api/admin/session'), {
          credentials: 'include',
        });
        const contentType = response.headers.get('content-type') || '';
        const data = contentType.includes('application/json')
          ? await response.json()
          : {};

        if (!response.ok) {
          // If session is expired (401), set flag and throw without retry
          if (response.status === 401) {
            isSessionExpiring = true;
            stopDashboardAutoRefresh();
            throw new Error('Session expired');
          }
          const error = data.error || 'Failed to refresh session';
          throw new Error(error);
        }

        if (data && data.csrfToken) {
          csrfToken = data.csrfToken;
        }

        updateSessionTokenFromResponse(data);

        state.authenticated = Boolean(data.authenticated);
        if (data.adminUsername) {
          state.adminUsername = data.adminUsername;
        }
        render();

        return data;
      }

      async function api(path, options = {}) {
        // Prevent new requests if session is already expiring
        if (isSessionExpiring) {
          throw new Error('Session expired');
        }

        const { _retry, ...requestOptions } = options || {};
        const opts = { ...requestOptions };
        opts.credentials = 'include';
        opts.headers = opts.headers ? { ...opts.headers } : {};
        if (opts.body && typeof opts.body !== 'string') {
          opts.headers['Content-Type'] = 'application/json';
          opts.body = JSON.stringify(opts.body);
        }
        if (csrfToken && opts.method && opts.method !== 'GET') {
          opts.headers['X-CSRF-Token'] = csrfToken;
        }
        if (sessionToken) {
          opts.headers['X-Session-Token'] = sessionToken;
        }

        const requestUrl = withSessionToken(path);
        const response = await fetch(requestUrl, opts);
        const contentType = response.headers.get('content-type') || '';
        const data = contentType.includes('application/json')
          ? await response.json()
          : {};

        if (data && data.csrfToken) {
          csrfToken = data.csrfToken;
        }

        updateSessionTokenFromResponse(data);

        const isLoginRequest =
          typeof path === 'string' && path.startsWith('/api/admin/login');

        if (response.status === 401 && isLoginRequest) {
          const errorMessage = data.error || 'Authentication failed';
          const error = new Error(errorMessage);
          error.status = response.status;
          throw error;
        }

        if (response.status === 401) {
          // Session has expired or user is not authenticated
          // Set flag immediately to prevent cascading retry attempts
          isSessionExpiring = true;

          // Stop any background processes
          stopDashboardAutoRefresh();
          setSessionToken(null);

          // Clear all state
          state.authenticated = false;
          setWorkspaceLoading(false);
          state.donors = [];
          state.shareLinks = [];
          state.events = [];
          state.settings = null;
          clearSettingsFormDirtyFlags();
          state.paypalPlan = null;
          state.paypalProduct = null;
          state.paypalPlanError = '';
          state.paypalPlanManageUrl = '';
          state.paypalPlanLoading = false;
          state.prospectShare = null;
          state.plex = null;
          state.support = {
            threads: [],
            activeThreadId: null,
            includeResolved: false,
            error: '',
            loaded: false,
          };

          setLoginStatus('Authentication required. Please sign in again.', 'error');
          render();

          const loginPanelVisible = loginPanel && !loginPanel.classList.contains('hidden');
          const reloadDelayMs = loginPanelVisible ? 1500 : 150;

          // Reload the page to ensure clean state after showing the login message
          console.log('Session expired. Reloading page...');
          setTimeout(() => {
            if (!loginPanel || !loginPanel.classList.contains('hidden')) {
              window.location.reload();
            }
          }, reloadDelayMs);

          throw new Error('Authentication required');
        }

        if (
          response.status === 403 &&
          data &&
          data.error === 'Invalid CSRF token' &&
          !_retry &&
          !isSessionExpiring
        ) {
          csrfToken = null;
          try {
            await refreshAdminSession();
          } catch (err) {
            console.error('Failed to recover from CSRF token error', err);
            throw new Error(data.error || 'Invalid CSRF token');
          }
          return api(path, { ...requestOptions, _retry: true });
        }

        if (response.status === 429) {
          stopDashboardAutoRefresh();
          // Preserve the server's specific error message which includes timing details
          const errorMessage =
            data.error || 'Too many requests. Please wait before trying again.';
          console.warn('Rate limit exceeded:', errorMessage);
          const error = new Error(errorMessage);
          error.status = response.status;
          throw error;
        }

        if (!response.ok) {
          const errorMessage = data.error || 'Request failed';
          const error = new Error(errorMessage);
          error.status = response.status;
          error.payload = data;
          throw error;
        }

        return data;
      }

      async function ensureCsrfToken() {
        if (csrfToken) {
          return csrfToken;
        }
        if (isSessionExpiring) {
          throw new Error('Session expired');
        }
        try {
          const data = await refreshAdminSession();
          csrfToken = data.csrfToken || csrfToken;
          return csrfToken;
        } catch (err) {
          console.error('Failed to refresh CSRF token', err);
          throw err;
        }
      }

      function getSupportThreads() {
        return Array.isArray(state.support && state.support.threads)
          ? state.support.threads
          : [];
      }

      function findSupportThread(threadId) {
        const threads = getSupportThreads();
        return threads.find(
          (thread) => thread && thread.request && thread.request.id === threadId
        );
      }

      function updateSupportThreadInState(updatedThread) {
        if (!updatedThread || !updatedThread.request) {
          return;
        }
        const threads = getSupportThreads();
        const filtered = threads.filter(
          (thread) =>
            !thread ||
            !thread.request ||
            thread.request.id !== updatedThread.request.id
        );
        filtered.push(updatedThread);
        filtered.sort((a, b) => {
          const aTime = a && a.request && a.request.updatedAt
            ? new Date(a.request.updatedAt).getTime()
            : 0;
          const bTime = b && b.request && b.request.updatedAt
            ? new Date(b.request.updatedAt).getTime()
            : 0;
          return bTime - aTime;
        });
        state.support.threads = filtered;
      }

      function removeSupportThreadFromState(threadId) {
        if (!threadId) {
          return;
        }
        const threads = getSupportThreads();
        const filtered = threads.filter(
          (thread) => !(thread && thread.request && thread.request.id === threadId)
        );
        state.support.threads = filtered;
        if (
          state.support.activeThreadId &&
          state.support.activeThreadId === threadId
        ) {
          state.support.activeThreadId = filtered.length
            ? filtered[0].request.id
            : null;
        }
      }

      function setSupportError(message = '', stateAttr = 'error') {
        if (!supportError) {
          return;
        }
        if (!message) {
          supportError.textContent = '';
          supportError.hidden = true;
          delete supportError.dataset.state;
          state.support.error = '';
          return;
        }
        supportError.textContent = message;
        supportError.hidden = false;
        if (stateAttr) {
          supportError.dataset.state = stateAttr;
        } else {
          delete supportError.dataset.state;
        }
        state.support.error = message;
      }

      function setSupportReplyStatusMessage(message = '', stateAttr = '') {
        if (!supportReplyStatus) {
          return;
        }
        supportReplyStatus.textContent = message;
        if (stateAttr) {
          supportReplyStatus.dataset.state = stateAttr;
        } else {
          delete supportReplyStatus.dataset.state;
        }
      }

      function renderSupportConversation() {
        if (!supportConversation) {
          return;
        }
        const thread = findSupportThread(state.support.activeThreadId);
        if (!thread) {
          supportConversation.hidden = true;
          setSupportReplyStatusMessage('');
          return;
        }

        supportConversation.hidden = false;
        const donorName =
          thread.request.donorDisplayName ||
          thread.request.donorName ||
          thread.request.donorEmail ||
          'Subscriber';
        if (supportRequestSubject) {
          supportRequestSubject.textContent =
            thread.request.subject || `Request #${thread.request.id}`;
        }
        const isResolved = Boolean(thread.request.resolved);
        if (supportRequestStatus) {
          supportRequestStatus.textContent = isResolved ? 'Resolved' : 'Open';
          supportRequestStatus.classList.toggle('support-status-open', !isResolved);
          supportRequestStatus.classList.toggle('support-status-resolved', isResolved);
        }
        if (supportRequestMeta) {
          const openedAt = formatDateTime(thread.request.createdAt);
          const updatedAt = formatDateTime(thread.request.updatedAt);
          supportRequestMeta.textContent = `${donorName} · Updated ${updatedAt} · Created ${openedAt}`;
        }
        if (supportMessageThread) {
          supportMessageThread.innerHTML = '';
          const messages = Array.isArray(thread.messages) ? thread.messages : [];
          if (messages.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'support-empty-state';
            empty.textContent = 'No messages yet.';
            supportMessageThread.appendChild(empty);
          } else {
            messages.forEach((message) => {
              const card = document.createElement('div');
              card.className = 'support-message-card';
              card.dataset.author = message.authorRole || 'donor';
              const authorEl = document.createElement('div');
              authorEl.className = 'support-message-author';
              authorEl.textContent =
                message.authorName ||
                (message.authorRole === 'admin' ? 'Admin' : donorName);
              const metaEl = document.createElement('div');
              metaEl.className = 'support-message-meta';
              metaEl.textContent = formatDateTime(message.createdAt);
              const bodyEl = document.createElement('div');
              bodyEl.textContent = message.body || '';
              card.append(authorEl, metaEl, bodyEl);
              supportMessageThread.appendChild(card);
            });
            supportMessageThread.scrollTop = supportMessageThread.scrollHeight;
          }
        }

        if (supportReplyTextarea) {
          supportReplyTextarea.value = supportDrafts.get(state.support.activeThreadId) || '';
        }
        if (supportReplyStatus) {
          setSupportReplyStatusMessage('');
        }
        if (supportMarkResolvedButton) {
          supportMarkResolvedButton.hidden = isResolved;
        }
        if (supportReopenButton) {
          supportReopenButton.hidden = !isResolved;
        }
      }

      function renderSupportPanel() {
        if (!supportPanel || !supportRequestList) {
          return;
        }

        if (supportIncludeResolved) {
          supportIncludeResolved.checked = Boolean(state.support.includeResolved);
        }

        const threads = getSupportThreads().filter(thread => !supportQuery ||
          [thread.request.subject, thread.request.donorDisplayName, thread.request.donorName, thread.request.donorEmail,
            ...(thread.messages || []).map(message => message.body)].some(value => String(value || '').toLowerCase().includes(supportQuery)));
        const summary = document.getElementById('support-summary');
        if (summary) summary.textContent = `${threads.length} shown · ${getSupportThreads().filter(thread => !thread.request.resolved).length} open`;
        supportRequestList.innerHTML = '';

        if (!state.support.loaded) {
          const loading = document.createElement('div');
          loading.className = 'loading-spinner';
          loading.innerHTML = '<div class="loading-spinner-ring"></div><span>Loading support requests</span>';
          supportRequestList.appendChild(loading);
        } else if (threads.length === 0) {
          state.support.activeThreadId = null;
          const empty = document.createElement('div');
          empty.className = 'empty-state';
          empty.innerHTML = state.support.error && getSupportThreads().length === 0
            ? '<strong>Conversations could not be loaded</strong><span>Use Refresh to try again. Your reply drafts are kept while this page stays open.</span>'
            : supportQuery
            ? '<strong>No matching conversations</strong><span>Try another subject or member name.</span>'
            : state.support.includeResolved
            ? `<div class="empty-state-icon"><svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4"/></svg></div><span class="empty-state-title">No support requests</span><span class="empty-state-description">There are no support requests to display.</span>`
            : `<div class="empty-state-icon"><svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/></svg></div><span class="empty-state-title">All caught up</span><span class="empty-state-description">No open support requests right now. Check back later or enable "Show resolved" to view past threads.</span>`;
          supportRequestList.appendChild(empty);
        } else {
          if (
            !threads.some((thread) => thread.request.id === state.support.activeThreadId)
          ) {
            state.support.activeThreadId = threads[0].request.id;
          }

          threads.forEach((thread) => {
            if (!thread || !thread.request) {
              return;
            }
            const card = document.createElement('button');
            card.type = 'button';
            card.className = 'support-request-card';
            card.setAttribute(
              'aria-current',
              thread.request.id === state.support.activeThreadId ? 'true' : 'false'
            );

            const subjectEl = document.createElement('h3');
            subjectEl.textContent =
              thread.request.subject || `Request #${thread.request.id}`;
            const statusEl = document.createElement('span');
            const resolved = Boolean(thread.request.resolved);
            statusEl.className = `support-status-pill ${resolved ? 'support-status-resolved' : 'support-status-open'}`;
            statusEl.textContent = resolved ? 'Resolved' : 'Open';
            const metaEl = document.createElement('div');
            metaEl.className = 'support-request-meta';
            const donorName =
              thread.request.donorDisplayName ||
              thread.request.donorName ||
              thread.request.donorEmail ||
              'Subscriber';
            metaEl.textContent = `${donorName} · Updated ${formatDateTime(
              thread.request.updatedAt
            )}`;

            card.append(subjectEl, statusEl, metaEl);
            card.addEventListener('click', () => {
              state.support.activeThreadId = thread.request.id;
              renderSupportPanel();
            });

            supportRequestList.appendChild(card);
          });
        }

        if (state.support.error) {
          setSupportError(state.support.error);
        } else {
          setSupportError('');
        }

        renderSupportConversation();
        updateSupportBadge();
        renderAdminMetrics();
      }

      function updateSupportBadge() {
        const supportTab = document.getElementById('dashboard-tab-support');
        if (!supportTab) return;
        let badge = supportTab.querySelector('.tab-badge');
        const threads = Array.isArray(state.support.threads) ? state.support.threads : [];
        const openCount = threads.filter(t => t && t.request && !t.request.resolved).length;
        if (openCount > 0) {
          if (!badge) {
            badge = document.createElement('span');
            badge.className = 'tab-badge';
            supportTab.appendChild(badge);
          }
          badge.textContent = openCount > 99 ? '99+' : String(openCount);
        } else if (badge) {
          badge.remove();
        }
      }

      function resetPendingTwoFactorSetup() {
        state.pendingTwoFactorSetup = null;
        if (adminTwoFactorSetupPanel) {
          adminTwoFactorSetupPanel.classList.add('hidden');
        }
        if (adminTwoFactorQr) {
          adminTwoFactorQr.removeAttribute('src');
        }
        if (adminTwoFactorManualKey) {
          adminTwoFactorManualKey.value = '';
        }
        if (adminTwoFactorCode) {
          adminTwoFactorCode.value = '';
        }
        if (adminTwoFactorVerifyButton) {
          adminTwoFactorVerifyButton.disabled = true;
          adminTwoFactorVerifyButton.hidden = adminTwoFactorVerifyButton.disabled;
        }
      }

      function applyTwoFactorState(twoFactor) {
        state.adminTwoFactor =
          twoFactor && typeof twoFactor === 'object'
            ? {
                enabled: Boolean(twoFactor.enabled),
                setupCompletedAt: twoFactor.setupCompletedAt || null,
              }
            : {
                enabled: false,
                setupCompletedAt: null,
              };
      }

      function applyAdminOnboardingState(onboarding) {
        state.adminOnboarding =
          onboarding && typeof onboarding === 'object'
            ? {
                adminSetupRequired: Boolean(onboarding.adminSetupRequired),
                twoFactorPromptPending: Boolean(onboarding.twoFactorPromptPending),
              }
            : {
                adminSetupRequired: false,
                twoFactorPromptPending: false,
              };
      }

      function showLoginTotpForm() {
        state.twoFactorPending = true;
        if (adminSetupForm) {
          adminSetupForm.classList.add('hidden');
        }
        if (loginForm) {
          loginForm.classList.add('hidden');
        }
        if (loginTotpForm) {
          loginTotpForm.classList.remove('hidden');
        }
        if (loginHelp) {
          loginHelp.textContent =
            'Enter the rotating code from your authenticator app to finish signing in.';
        }
        if (loginTitle) {
          loginTitle.textContent = 'Two-Factor Verification';
        }
        if (loginTotpCodeInput) {
          loginTotpCodeInput.value = '';
          loginTotpCodeInput.focus();
        }
      }

      function showLoginPasswordForm() {
        state.twoFactorPending = false;
        const requiresSetup = Boolean(
          state.adminOnboarding && state.adminOnboarding.adminSetupRequired
        );
        if (adminSetupForm) {
          adminSetupForm.classList.toggle('hidden', !requiresSetup);
        }
        if (loginForm) {
          loginForm.classList.toggle('hidden', requiresSetup);
        }
        if (loginTotpForm) {
          loginTotpForm.classList.add('hidden');
        }
        if (loginTitle) {
          loginTitle.textContent = requiresSetup
            ? 'Complete First-Time Setup'
            : 'Admin Sign In';
        }
        if (loginHelp) {
          loginHelp.innerHTML = requiresSetup
            ? `Create the first admin account for this ${getBrandName()} install. Your existing subscriber and application data will remain untouched.`
            : `Use your ${getBrandName()} admin username and password to sign in.`;
        }
        if (loginPasswordInput) {
          loginPasswordInput.value = '';
        }
        if (adminSetupUsernameInput) {
          adminSetupUsernameInput.value = state.adminUsername || '';
        }
        if (adminSetupPasswordInput) {
          adminSetupPasswordInput.value = '';
        }
        if (adminSetupConfirmPasswordInput) {
          adminSetupConfirmPasswordInput.value = '';
        }
      }

      function setServiceSummaryCard(stateEl, copyEl, configured, configuredText, missingText) {
        if (!stateEl || !copyEl) {
          return;
        }
        stateEl.dataset.status = configured ? 'active' : 'pending';
        stateEl.textContent = configured ? 'Ready' : 'Needs review';
        copyEl.textContent = configured ? configuredText : missingText;
      }

      function getSetupConfiguration(settings) {
        const nextSettings = settings || {};
        const app = nextSettings.app || {};
        const paypal = nextSettings.paypal || {};
        const smtp = nextSettings.smtp || {};
        const plex = nextSettings.plex || {};
        return {
          appConfigured: [app.publicBaseUrl].some(hasNonEmptyValue),
          paypalConfigured: [
            paypal.clientId,
            paypal.clientSecret,
            paypal.webhookId,
            paypal.planId,
          ].every(hasNonEmptyValue),
          smtpConfigured: [smtp.host, smtp.user, smtp.pass, smtp.from].every(
            hasNonEmptyValue
          ),
          plexConfigured: getActiveMediaServer(nextSettings).configured,
        };
      }

      const MEDIA_SERVER_LABELS = { plex: 'Plex', silo: 'Silo' };

      function getActiveMediaServer(settings) {
        const nextSettings = settings || {};
        const mediaServer = nextSettings.mediaServer || {};
        const id = mediaServer.provider === 'silo' ? 'silo' : 'plex';
        const group = nextSettings[id] || {};
        const configured =
          id === 'silo'
            ? [group.baseUrl, group.apiKey].every(hasNonEmptyValue)
            : [group.baseUrl, group.token].every(hasNonEmptyValue);
        return { id, label: MEDIA_SERVER_LABELS[id], configured };
      }

      function renderMediaServerForms() {
        const select = document.getElementById('media-server-provider');
        const saved = getActiveMediaServer(state.settings || {}).id;
        const chosen = select && select.value ? select.value : saved;
        document
          .querySelectorAll('.settings-form[data-media-provider]')
          .forEach((form) => {
            form.hidden = form.dataset.mediaProvider !== chosen;
          });
        const help = document.getElementById('media-server-provider-help');
        if (help) {
          help.textContent =
            chosen !== saved
              ? `Unsaved: ${MEDIA_SERVER_LABELS[saved]} is still active. Configure and test ${MEDIA_SERVER_LABELS[chosen]} below, then save this choice.`
              : `${MEDIA_SERVER_LABELS[saved]} is active. New invites and revocations use it.`;
        }
        maybeLoadVisibleLibraryCatalogs();
        renderIntegrationIndex();
      }

      // --- Library catalog (Integrations) ----------------------------------
      // Each provider form has one catalog. Available/Hidden changes save
      // immediately; the form's own Save button never touches them.

      function createLibraryCatalogEntry() {
        return {
          catalog: null,
          warning: null,
          error: '',
          loading: false,
          loadedAt: 0,
          requestSeq: 0,
          saving: {},
          feedback: {},
        };
      }

      function libraryTypeIcon(type) {
        const value = String(type || '').trim().toLowerCase();
        if (value === 'movie' || value === 'movies') return 'film';
        if (value === 'show' || value === 'shows' || value === 'tvshows' || value === 'tv') return 'tv';
        if (value === 'artist' || value === 'music') return 'music';
        if (value === 'photo' || value === 'photos') return 'image';
        return 'library';
      }

      function formatLibraryMemberCount(value) {
        const count = Number(value) || 0;
        if (count <= 0) return 'No members';
        return count === 1 ? '1 member' : `${count} members`;
      }

      function createLucideIcon(name, className) {
        const icon = document.createElement('i');
        icon.setAttribute('data-lucide', name);
        icon.setAttribute('aria-hidden', 'true');
        if (className) icon.className = className;
        return icon;
      }

      function refreshLucideIcons() {
        if (typeof lucide !== 'undefined' && lucide && typeof lucide.createIcons === 'function') {
          lucide.createIcons();
        }
      }

      function normalizeCatalogLibrary(library) {
        if (!library || library.id == null || String(library.id) === '') return null;
        return {
          id: String(library.id),
          title: library.title ? String(library.title) : 'Untitled library',
          type: library.type ? String(library.type) : '',
          visibility: library.visibility === 'hidden' ? 'hidden' : 'available',
          members: Number(library.members) || 0,
        };
      }

      function getLibraryCatalogContainer(provider) {
        return document.querySelector(`[data-library-catalog="${provider}"]`);
      }

      function isLibraryCatalogVisible(container) {
        const form = container ? container.closest('form') : null;
        return Boolean(container && !(form && form.hidden));
      }

      function ensureLibraryCatalogLoaded(provider, { maxAgeMs = Infinity } = {}) {
        const entry = libraryCatalogs[provider];
        if (!entry || !state.authenticated || entry.loading) return;
        const neverLoaded = !entry.catalog && !entry.error;
        const stale = entry.loadedAt > 0 && Date.now() - entry.loadedAt > maxAgeMs;
        if (neverLoaded || stale) {
          loadLibraryCatalog(provider);
        }
      }

      function maybeLoadVisibleLibraryCatalogs(options = {}) {
        if (!libraryCatalogReady) return;
        if (activeDashboardView !== 'integration' || !state.authenticated || !state.settings) {
          return;
        }
        Object.keys(libraryCatalogs).forEach((provider) => {
          if (isLibraryCatalogVisible(getLibraryCatalogContainer(provider))) {
            ensureLibraryCatalogLoaded(provider, options);
          }
        });
      }

      function resetLibraryCatalogs() {
        Object.keys(libraryCatalogs).forEach((provider) => {
          const entry = libraryCatalogs[provider];
          Object.values(entry.feedback).forEach((item) => {
            if (item && item.timer) clearTimeout(item.timer);
          });
          libraryCatalogs[provider] = createLibraryCatalogEntry();
          // Drop any response still in flight for the old session.
          libraryCatalogs[provider].requestSeq = entry.requestSeq + 1;
          renderLibraryCatalog(provider);
        });
      }

      async function loadLibraryCatalog(provider) {
        const entry = libraryCatalogs[provider];
        if (!entry) return;
        entry.requestSeq += 1;
        const seq = entry.requestSeq;
        entry.loading = true;
        renderLibraryCatalog(provider);
        try {
          const data = await api(
            `/api/admin/media-server/libraries?provider=${encodeURIComponent(provider)}`
          );
          if (seq !== libraryCatalogs[provider].requestSeq) return;
          entry.catalog = (Array.isArray(data && data.catalog) ? data.catalog : [])
            .map(normalizeCatalogLibrary)
            .filter(Boolean);
          entry.warning = data && data.warning ? String(data.warning) : null;
          entry.error = '';
          entry.loadedAt = Date.now();
        } catch (err) {
          if (seq !== libraryCatalogs[provider].requestSeq) return;
          entry.error = (err && err.message) || 'Could not load libraries.';
          entry.loadedAt = Date.now();
        } finally {
          if (seq === libraryCatalogs[provider].requestSeq) {
            entry.loading = false;
            renderLibraryCatalog(provider);
          }
        }
      }

      function setLibraryRowFeedback(provider, libraryId, feedback) {
        const entry = libraryCatalogs[provider];
        if (!entry) return;
        const previous = entry.feedback[libraryId];
        if (previous && previous.timer) clearTimeout(previous.timer);
        if (!feedback) {
          delete entry.feedback[libraryId];
          return;
        }
        const next = { ...feedback };
        if (feedback.autoClearMs) {
          next.timer = setTimeout(() => {
            if (libraryCatalogs[provider].feedback[libraryId] === next) {
              delete libraryCatalogs[provider].feedback[libraryId];
              renderLibraryCatalog(provider);
            }
          }, feedback.autoClearMs);
        }
        entry.feedback[libraryId] = next;
      }

      function buildLibraryCatalogSkeleton() {
        const fragment = document.createDocumentFragment();
        for (let index = 0; index < 3; index += 1) {
          const row = document.createElement('li');
          row.className = 'library-catalog-row library-catalog-row--skeleton';
          row.setAttribute('aria-hidden', 'true');
          row.innerHTML =
            '<span class="library-catalog-icon"></span>' +
            '<span class="library-catalog-main"><span class="library-skeleton-bar"></span>' +
            '<span class="library-skeleton-bar library-skeleton-bar--short"></span></span>' +
            '<span class="library-skeleton-pill"></span>';
          fragment.appendChild(row);
        }
        return fragment;
      }

      function buildLibraryCatalogRow(provider, library) {
        const entry = libraryCatalogs[provider];
        const saving = Boolean(entry.saving[library.id]);
        const row = document.createElement('li');
        row.className = 'library-catalog-row';
        row.dataset.libraryId = library.id;
        row.dataset.visibility = library.visibility;
        if (saving) row.setAttribute('aria-busy', 'true');

        const icon = document.createElement('span');
        icon.className = 'library-catalog-icon';
        icon.appendChild(createLucideIcon(libraryTypeIcon(library.type)));

        const main = document.createElement('div');
        main.className = 'library-catalog-main';
        const title = document.createElement('span');
        title.className = 'library-catalog-title';
        title.textContent = library.title;
        const meta = document.createElement('span');
        meta.className = 'library-catalog-meta';
        meta.textContent = formatLibraryMemberCount(library.members);
        main.append(title, meta);

        const feedback = entry.feedback[library.id];
        const status = document.createElement('span');
        status.className = 'library-catalog-row-status';
        status.setAttribute('role', 'status');
        if (saving) {
          status.dataset.tone = 'pending';
          status.textContent = 'Saving…';
        } else if (feedback) {
          status.dataset.tone = feedback.tone;
          if (feedback.tone === 'success') {
            status.appendChild(createLucideIcon('check'));
          }
          status.appendChild(document.createTextNode(feedback.text));
        }
        main.appendChild(status);

        const group = document.createElement('div');
        group.className = 'library-segment';
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', `Who can choose ${library.title}`);
        [
          ['available', 'Available'],
          ['hidden', 'Hidden'],
        ].forEach(([value, label]) => {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'library-segment-option';
          button.dataset.libraryVisibility = value;
          button.textContent = label;
          button.setAttribute('aria-pressed', library.visibility === value ? 'true' : 'false');
          // aria-disabled (not disabled) so keyboard focus survives the save.
          if (saving) button.setAttribute('aria-disabled', 'true');
          group.appendChild(button);
        });

        row.append(icon, main, group);
        return row;
      }

      function renderLibraryCatalog(provider) {
        const container = getLibraryCatalogContainer(provider);
        const entry = libraryCatalogs[provider];
        if (!container || !entry) return;
        const list = container.querySelector('[data-library-catalog-list]');
        const note = container.querySelector('[data-library-catalog-note]');
        const empty = container.querySelector('[data-library-catalog-empty]');
        const refresh = container.querySelector('[data-library-catalog-refresh]');
        if (!list) return;

        // Re-rendering replaces the buttons; keep keyboard focus where it was.
        const active = document.activeElement;
        let focusKey = null;
        if (active && container.contains(active) && active.dataset && active.dataset.libraryVisibility) {
          const activeRow = active.closest('[data-library-id]');
          if (activeRow) {
            focusKey = { id: activeRow.dataset.libraryId, visibility: active.dataset.libraryVisibility };
          }
        }

        container.setAttribute('aria-busy', entry.loading ? 'true' : 'false');
        if (refresh) {
          refresh.disabled = entry.loading;
          refresh.classList.toggle('is-refreshing', entry.loading);
        }

        if (note) {
          let text = '';
          let tone = '';
          if (entry.error) {
            text = entry.catalog && entry.catalog.length
              ? `Showing the last list — ${entry.error}`
              : entry.error;
            tone = 'error';
          } else if (entry.warning) {
            text = `Showing saved list — ${entry.warning}`;
            tone = 'warning';
          }
          note.textContent = text;
          note.dataset.tone = tone;
          note.hidden = !text;
        }

        const catalog = entry.catalog;
        if (!catalog) {
          list.replaceChildren();
          if (entry.loading) {
            list.appendChild(buildLibraryCatalogSkeleton());
          }
          list.hidden = !entry.loading;
          if (empty) empty.hidden = true;
          return;
        }

        if (!catalog.length) {
          list.replaceChildren();
          list.hidden = true;
          if (empty) empty.hidden = false;
          refreshLucideIcons();
          return;
        }

        if (empty) empty.hidden = true;
        list.hidden = false;
        list.replaceChildren(...catalog.map((library) => buildLibraryCatalogRow(provider, library)));
        refreshLucideIcons();

        if (focusKey) {
          const rows = Array.from(list.querySelectorAll('[data-library-id]'));
          const row = rows.find((item) => item.dataset.libraryId === focusKey.id);
          const target = row
            ? row.querySelector(`[data-library-visibility="${focusKey.visibility}"]`)
            : null;
          if (target) target.focus({ preventScroll: true });
        }
      }

      async function setLibraryVisibility(provider, libraryId, visibility) {
        const entry = libraryCatalogs[provider];
        if (!entry || !Array.isArray(entry.catalog)) return;
        const library = entry.catalog.find((item) => item.id === libraryId);
        if (!library || library.visibility === visibility || entry.saving[libraryId]) return;

        const previous = library.visibility;
        library.visibility = visibility;
        entry.saving[libraryId] = true;
        setLibraryRowFeedback(provider, libraryId, null);
        renderLibraryCatalog(provider);

        try {
          const data = await api('/api/admin/media-server/libraries', {
            method: 'PUT',
            body: { provider, visibility: { [libraryId]: visibility } },
          });
          if (libraryCatalogs[provider] !== entry) return;
          if (Array.isArray(data && data.catalog)) {
            const next = data.catalog.map(normalizeCatalogLibrary).filter(Boolean);
            // Rows with their own save still in flight keep what the admin picked.
            next.forEach((item) => {
              if (item.id !== libraryId && entry.saving[item.id]) {
                const current = entry.catalog.find((existing) => existing.id === item.id);
                if (current) item.visibility = current.visibility;
              }
            });
            entry.catalog = next;
            // A list request that started before this save would undo it.
            entry.requestSeq += 1;
            entry.loading = false;
          }
          const held = Number(data && data.stillHeldBy && data.stillHeldBy[libraryId]) || 0;
          if (visibility === 'hidden' && held > 0) {
            setLibraryRowFeedback(provider, libraryId, {
              tone: 'note',
              text: `Saved. ${held === 1 ? '1 member keeps' : `${held} members keep`} it until they remove it.`,
            });
          } else {
            setLibraryRowFeedback(provider, libraryId, {
              tone: 'success',
              text: 'Saved',
              autoClearMs: LIBRARY_SAVED_FEEDBACK_MS,
            });
          }
        } catch (err) {
          if (libraryCatalogs[provider] !== entry) return;
          const current = entry.catalog.find((item) => item.id === libraryId);
          if (current) current.visibility = previous;
          setLibraryRowFeedback(provider, libraryId, {
            tone: 'error',
            text: (err && err.message) || 'Could not save. Try again.',
          });
        } finally {
          if (libraryCatalogs[provider] === entry) {
            delete entry.saving[libraryId];
            renderLibraryCatalog(provider);
          }
        }
      }

      document.querySelectorAll('[data-library-catalog]').forEach((container) => {
        const provider = container.dataset.libraryCatalog;
        if (!libraryCatalogs[provider]) return;
        container.addEventListener('click', (event) => {
          const refresh = event.target.closest('[data-library-catalog-refresh]');
          if (refresh) {
            event.preventDefault();
            if (!refresh.disabled) loadLibraryCatalog(provider);
            return;
          }
          const option = event.target.closest('[data-library-visibility]');
          if (option && container.contains(option)) {
            event.preventDefault();
            const row = option.closest('[data-library-id]');
            if (row && option.getAttribute('aria-disabled') !== 'true') {
              setLibraryVisibility(provider, row.dataset.libraryId, option.dataset.libraryVisibility);
            }
          }
        });
      });

      libraryCatalogReady = true;

      // --- Subscriber libraries (detail panel) ------------------------------
      function createDonorLibrariesState(donorId = null) {
        return {
          donorId,
          data: null,
          loading: false,
          error: '',
          dirty: false,
          saving: false,
          message: null,
          seq: 0,
        };
      }

      function normalizeDonorLibraryOptions(options) {
        return (Array.isArray(options) ? options : [])
          .filter((option) => option && option.id != null && String(option.id) !== '')
          .map((option) => ({
            id: String(option.id),
            title: option.title ? String(option.title) : 'Untitled library',
            type: option.type ? String(option.type) : '',
            selected: Boolean(option.selected),
            grantedByAdmin: Boolean(option.grantedByAdmin),
            hidden: Boolean(option.hidden),
          }));
      }

      function renderDonorLibraries(donor) {
        const container = document.getElementById('donor-detail-libraries');
        if (!container) return;
        const donorId = donor && donor.id != null ? String(donor.id) : null;
        if (!donorId) {
          donorLibrariesState = createDonorLibrariesState(null);
          container.replaceChildren();
          return;
        }
        if (donorLibrariesState.donorId === donorId) {
          // Background refreshes re-render the panel; keep unsaved ticks.
          return;
        }
        donorLibrariesState = createDonorLibrariesState(donorId);
        loadDonorLibraries(donorId);
      }

      function forgetDonorLibraries() {
        donorLibrariesState = createDonorLibrariesState(null);
      }

      async function loadDonorLibraries(donorId) {
        const current = donorLibrariesState;
        current.seq += 1;
        const seq = current.seq;
        current.loading = true;
        current.error = '';
        paintDonorLibraries();
        try {
          const data = await api(`/api/admin/subscribers/${encodeURIComponent(donorId)}/libraries`);
          if (donorLibrariesState !== current || current.seq !== seq) return;
          current.data = {
            provider: data && data.provider ? String(data.provider) : '',
            canChangeLater: Boolean(data && data.canChangeLater),
            chosen: Boolean(data && data.chosen),
            options: normalizeDonorLibraryOptions(data && data.options),
          };
        } catch (err) {
          if (donorLibrariesState !== current || current.seq !== seq) return;
          current.error = (err && err.message) || 'Could not load libraries.';
        } finally {
          if (donorLibrariesState === current && current.seq === seq) {
            current.loading = false;
            paintDonorLibraries();
          }
        }
      }

      function donorLibraryTagText(option, checked) {
        if (!option.hidden) return '';
        return checked ? 'Hidden — granted to this member' : 'Hidden';
      }

      function createDonorLibraryNote(icon, text, tone) {
        const note = document.createElement('p');
        note.className = 'donor-libraries-note';
        if (tone) note.dataset.tone = tone;
        note.append(createLucideIcon(icon), document.createTextNode(text));
        return note;
      }

      function paintDonorLibraries() {
        const container = document.getElementById('donor-detail-libraries');
        if (!container) return;
        const current = donorLibrariesState;
        const focusedSave = document.activeElement
          && container.contains(document.activeElement)
          && document.activeElement.hasAttribute('data-donor-libraries-save');

        container.setAttribute('aria-busy', current.loading || current.saving ? 'true' : 'false');

        if (!current.data) {
          if (current.loading || !current.error) {
            const loading = document.createElement('p');
            loading.className = 'donor-libraries-loading';
            loading.textContent = 'Loading libraries…';
            container.replaceChildren(loading);
            return;
          }
          const error = document.createElement('p');
          error.className = 'donor-libraries-status';
          error.dataset.tone = 'error';
          error.setAttribute('role', 'alert');
          error.textContent = current.error;
          const retry = document.createElement('button');
          retry.type = 'button';
          retry.className = 'secondary donor-libraries-retry';
          retry.textContent = 'Try again';
          retry.addEventListener('click', () => {
            if (current.donorId) loadDonorLibraries(current.donorId);
          });
          container.replaceChildren(error, retry);
          return;
        }

        const { data } = current;
        const parts = [];
        if (!data.chosen) {
          parts.push(createDonorLibraryNote('info', 'Member hasn\'t chosen yet — using the available defaults.'));
        }
        if (!data.canChangeLater) {
          parts.push(
            createDonorLibraryNote(
              'lock',
              'Plex libraries are fixed once an invite exists; changes apply to their next invite.'
            )
          );
        }

        if (!data.options.length) {
          parts.push(
            createDonorLibraryNote(
              'library',
              'No libraries yet. Connect and test the media server in Integrations to load them.'
            )
          );
          container.replaceChildren(...parts);
          refreshLucideIcons();
          return;
        }

        const list = document.createElement('ul');
        list.className = 'donor-libraries-list';
        data.options.forEach((option) => {
          const item = document.createElement('li');
          const label = document.createElement('label');
          label.className = 'donor-library-option';
          label.dataset.hidden = option.hidden ? 'true' : 'false';

          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.value = option.id;
          checkbox.checked = option.selected;
          checkbox.disabled = current.saving;
          checkbox.dataset.donorLibrary = 'true';

          const icon = document.createElement('span');
          icon.className = 'donor-library-icon';
          icon.appendChild(createLucideIcon(libraryTypeIcon(option.type)));

          const title = document.createElement('span');
          title.className = 'donor-library-title';
          title.textContent = option.title;

          const tag = document.createElement('span');
          tag.className = 'donor-library-tag';
          const syncTag = () => {
            const text = donorLibraryTagText(option, checkbox.checked);
            tag.textContent = text;
            tag.hidden = !text;
            tag.dataset.granted = option.hidden && checkbox.checked ? 'true' : 'false';
          };
          syncTag();

          checkbox.addEventListener('change', () => {
            syncTag();
            current.dirty = true;
            current.message = null;
            const status = container.querySelector('[data-donor-libraries-status]');
            if (status) {
              status.textContent = '';
              delete status.dataset.tone;
            }
          });

          label.append(checkbox, icon, title, tag);
          item.appendChild(label);
          list.appendChild(item);
        });
        parts.push(list);

        const actions = document.createElement('div');
        actions.className = 'donor-libraries-actions';
        const save = document.createElement('button');
        save.type = 'button';
        save.className = 'donor-libraries-save';
        save.setAttribute('data-donor-libraries-save', '');
        save.textContent = current.saving ? 'Saving…' : 'Save libraries';
        save.disabled = current.saving;
        save.addEventListener('click', () => saveDonorLibraries());
        const status = document.createElement('p');
        status.className = 'donor-libraries-status';
        status.setAttribute('data-donor-libraries-status', '');
        status.setAttribute('role', 'status');
        status.setAttribute('aria-live', 'polite');
        if (current.message) {
          status.dataset.tone = current.message.tone;
          status.textContent = current.message.text;
        }
        actions.append(save, status);
        parts.push(actions);

        container.replaceChildren(...parts);
        refreshLucideIcons();
        if (focusedSave) save.focus({ preventScroll: true });
      }

      async function saveDonorLibraries() {
        const current = donorLibrariesState;
        const container = document.getElementById('donor-detail-libraries');
        if (!container || !current.data || current.saving || !current.donorId) return;
        const libraryIds = Array.from(
          container.querySelectorAll('input[data-donor-library]:checked')
        ).map((input) => input.value);
        if (!libraryIds.length) {
          current.message = { tone: 'error', text: 'Choose at least one library.' };
          paintDonorLibraries();
          return;
        }
        // Keep the ticks the admin made while the request runs.
        const selected = new Set(libraryIds);
        current.data.options.forEach((option) => {
          option.selected = selected.has(option.id);
        });
        current.saving = true;
        current.message = null;
        paintDonorLibraries();
        try {
          const data = await api(
            `/api/admin/subscribers/${encodeURIComponent(current.donorId)}/libraries`,
            { method: 'PUT', body: { libraryIds } }
          );
          if (donorLibrariesState !== current) return;
          current.data.chosen = data && data.chosen !== false;
          if (data && Array.isArray(data.options)) {
            current.data.options = normalizeDonorLibraryOptions(data.options);
          }
          current.dirty = false;
          current.message = {
            tone: 'success',
            text: (data && data.message) || 'Saved.',
          };
        } catch (err) {
          if (donorLibrariesState !== current) return;
          current.message = {
            tone: 'error',
            text: (err && err.message) || 'Could not save libraries.',
          };
        } finally {
          if (donorLibrariesState === current) {
            current.saving = false;
            paintDonorLibraries();
          }
        }
      }

      const serverNameTextCache = new WeakMap();

      /*
       * Static markup says "Plex". When another media server is active, rewrite
       * visible text nodes (never the Plex settings form itself). Originals are
       * remembered so switching back restores the exact copy.
       */
      function applyServerNameToStaticText() {
        if (!document.body || typeof document.createTreeWalker !== 'function') {
          return;
        }
        const label = serverName();
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node) {
          const parent = node.parentElement;
          if (
            parent &&
            !parent.closest(
              "script, style, [data-media-provider='plex'], [data-keep-server-name], #integration-mediaServer, #media-server-move"
            )
          ) {
            let entry = serverNameTextCache.get(node);
            if (!entry || node.nodeValue !== entry.written) {
              entry = /\bPlex\b/.test(node.nodeValue)
                ? { original: node.nodeValue, written: node.nodeValue }
                : null;
            }
            if (entry) {
              const next = entry.original.replace(/\bPlex\b/g, label);
              entry.written = next;
              serverNameTextCache.set(node, entry);
              if (node.nodeValue !== next) {
                node.nodeValue = next;
              }
            }
          }
          node = walker.nextNode();
        }
      }

      function formatSystemHealthTime(value) {
        if (!value) {
          return '';
        }
        const parsed = new Date(value);
        if (Number.isNaN(parsed.getTime())) {
          return '';
        }
        return `Last tested ${formatDateTime(parsed)}`;
      }

      function getSystemHealthState(group, configured) {
        if (!configured) {
          return {
            key: 'missing',
            label: 'Not configured',
            status: 'pending',
            message: 'Add the required settings to continue.',
            testedAt: '',
            ready: false,
          };
        }

        const health =
          state.settings && state.settings.health
            ? state.settings.health
            : {};
        const persistedStatus = health[`${group}Status`] || 'untested';
        const persistedMessage = health[`${group}Message`] || '';
        const testedAt = health[`${group}TestedAt`] || '';

        if (persistedStatus === 'verified') {
          return {
            key: 'verified',
            label: 'Verified',
            status: 'active',
            message: persistedMessage || 'Connection test passed.',
            testedAt,
            ready: true,
          };
        }
        if (persistedStatus === 'failed') {
          return {
            key: 'failed',
            label: 'Test failed',
            status: 'failed',
            message: persistedMessage || 'The latest connection test failed.',
            testedAt,
            ready: false,
          };
        }
        return {
          key: 'saved',
          label: 'Saved · untested',
          status: 'pending',
          message: 'Settings are saved. Run the test to verify them.',
          testedAt: '',
          ready: false,
        };
      }

      function renderSystemHealthCard(group, stateEl, configured, healthGroup) {
        const healthState = getSystemHealthState(healthGroup || group, configured);
        const card = adminSetupChecklist
          ? adminSetupChecklist.querySelector(`[data-health-card='${group}']`)
          : null;
        const copy = document.getElementById(
          `setup-check-${group === 'smtp' ? 'email' : group}-copy`
        );
        const meta = document.getElementById(
          `setup-check-${group === 'smtp' ? 'email' : group}-meta`
        );
        const testButton = card ? card.querySelector('[data-health-test]') : null;

        if (stateEl) {
          stateEl.dataset.status = healthState.status;
          stateEl.textContent = healthState.label;
        }
        if (card) {
          card.dataset.healthState = healthState.key;
        }
        if (copy) {
          copy.textContent = healthState.message;
        }
        if (meta) {
          meta.textContent =
            formatSystemHealthTime(healthState.testedAt) ||
            (configured ? 'Not tested yet' : 'Required settings are missing');
        }
        if (testButton) {
          testButton.disabled = !configured;
        }
        return healthState;
      }

      function updateIntegrationBadge(settings) {
        if (!integrationTab) {
          return;
        }
        let badge = integrationTab.querySelector('.tab-badge');
        if (!state.authenticated) {
          if (badge) {
            badge.remove();
          }
          return;
        }
        if (!settings || typeof settings !== 'object') {
          if (badge) {
            badge.remove();
          }
          return;
        }
        const nextSettings = settings || {};
        const app = nextSettings.app || {};
        const paypal = nextSettings.paypal || {};
        const smtp = nextSettings.smtp || {};
        const plex = nextSettings.plex || {};
        const configuredCount = [
          [app.publicBaseUrl, app.overseerrBaseUrl].some(hasNonEmptyValue),
          [paypal.clientId, paypal.clientSecret, paypal.webhookId, paypal.planId].every(hasNonEmptyValue),
          [smtp.host, smtp.user, smtp.pass, smtp.from].every(hasNonEmptyValue),
          getActiveMediaServer(nextSettings).configured,
        ].filter(Boolean).length;
        const missingCount = 4 - configuredCount;
        if (missingCount > 0) {
          if (!badge) {
            badge = document.createElement('span');
            badge.className = 'tab-badge';
            integrationTab.appendChild(badge);
          }
          badge.dataset.tone = 'warning';
          badge.textContent = String(missingCount);
        } else if (badge) {
          badge.remove();
        }
      }

      function renderServiceSummary() {
        const settings = state.settings || {};
        const app = settings.app || {};
        const paypal = settings.paypal || {};
        const smtp = settings.smtp || {};
        const plex = settings.plex || {};

        setServiceSummaryCard(
          serviceSummaryAppState,
          serviceSummaryAppCopy,
          [app.publicBaseUrl, app.overseerrBaseUrl].some(hasNonEmptyValue),
          'Public links and request URLs are configured.',
          'Add the public base URL and optional request URL used by subscribers.'
        );
        setServiceSummaryCard(
          serviceSummaryPaypalState,
          serviceSummaryPaypalCopy,
          [paypal.clientId, paypal.clientSecret, paypal.webhookId, paypal.planId].every(hasNonEmptyValue),
          'Billing credentials and plan details are saved.',
          'Save client credentials, webhook ID, and plan ID before checkout can work.'
        );
        setServiceSummaryCard(
          serviceSummarySmtpState,
          serviceSummarySmtpCopy,
          [smtp.host, smtp.user, smtp.pass, smtp.from].every(hasNonEmptyValue),
          'Email delivery is configured for invites and notifications.',
          'Complete SMTP settings so support, invites, and alerts can be delivered.'
        );
        const activeServer = getActiveMediaServer(settings);
        const serviceSummaryPlexTitle = document.getElementById(
          'service-summary-plex-title'
        );
        if (serviceSummaryPlexTitle) {
          serviceSummaryPlexTitle.textContent = activeServer.label;
        }
        setServiceSummaryCard(
          serviceSummaryPlexState,
          serviceSummaryPlexCopy,
          activeServer.configured,
          `${activeServer.label} connection details are saved.`,
          activeServer.id === 'silo'
            ? 'Add your Silo server URL and an administrator API key to send invites.'
            : 'Add your Plex server URL and token to send invites from the dashboard.'
        );
        updateIntegrationBadge(settings);
        renderIntegrationIndex();
      }

      // --- Integrations section index ---------------------------------------
      // A sticky list of the visible settings sections, each with the same
      // status its summary card shows, so the long settings page can be
      // navigated without scrolling through it.
      var integrationIndex = document.getElementById('integration-index');
      var integrationStatusSources = {
        app: () => serviceSummaryAppState,
        paypal: () => serviceSummaryPaypalState,
        smtp: () => serviceSummarySmtpState,
        plex: () => serviceSummaryPlexState,
        silo: () => serviceSummaryPlexState,
      };
      var integrationIndexObserver = null;

      function getIntegrationSections() {
        return Array.from(
          document.querySelectorAll('#settings-panel .integration-sections > .settings-form')
        ).filter((section) => !section.hidden && section.id);
      }

      function scrollToIntegrationSection(section) {
        if (!section) return;
        section.scrollIntoView({
          behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
          block: 'start',
        });
        const heading = section.querySelector('h3');
        if (heading) {
          heading.setAttribute('tabindex', '-1');
          heading.focus({ preventScroll: true });
        }
      }

      function renderIntegrationIndex() {
        if (!integrationIndex) return;
        const sections = getIntegrationSections();
        const list = document.createElement('ol');
        sections.forEach((section) => {
          const heading = section.querySelector('h3');
          const item = document.createElement('li');
          const link = document.createElement('a');
          link.href = `#${section.id}`;
          link.dataset.integrationTarget = section.id;
          const label = document.createElement('span');
          label.textContent = heading ? heading.textContent.trim() : section.id;
          link.appendChild(label);
          const source = integrationStatusSources[section.dataset.group];
          const pill = source ? source() : null;
          if (pill) {
            const dot = document.createElement('span');
            dot.className = 'integration-index-status';
            dot.dataset.status = pill.dataset.status || 'pending';
            dot.textContent = pill.textContent.trim();
            link.appendChild(dot);
          }
          link.addEventListener('click', (event) => {
            event.preventDefault();
            scrollToIntegrationSection(section);
          });
          item.appendChild(link);
          list.appendChild(item);
        });
        integrationIndex.replaceChildren(list);
        observeIntegrationSections(sections);
      }

      function observeIntegrationSections(sections) {
        if (integrationIndexObserver) integrationIndexObserver.disconnect();
        if (typeof IntersectionObserver !== 'function' || !integrationIndex) return;
        integrationIndexObserver = new IntersectionObserver(
          (entries) => {
            const visible = entries
              .filter((entry) => entry.isIntersecting)
              .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
            if (!visible.length) return;
            const activeId = visible[0].target.id;
            integrationIndex.querySelectorAll('a[data-integration-target]').forEach((link) => {
              if (link.dataset.integrationTarget === activeId) {
                link.setAttribute('aria-current', 'location');
              } else {
                link.removeAttribute('aria-current');
              }
            });
          },
          { rootMargin: '-90px 0px -60% 0px' }
        );
        sections.forEach((section) => integrationIndexObserver.observe(section));
      }

      const serviceSummaryGrid = document.getElementById('service-summary-grid');
      if (serviceSummaryGrid) {
        serviceSummaryGrid.addEventListener('click', (event) => {
          const card = event.target.closest('[data-integration-jump]');
          if (!card) return;
          const target =
            card.dataset.integrationJump === 'media'
              ? getActiveMediaServer(state.settings || {}).id
              : card.dataset.integrationJump;
          scrollToIntegrationSection(document.getElementById(`integration-${target}`));
        });
      }

      function renderSetupChecklist() {
        if (!adminSetupChecklist) {
          return;
        }
        const setup = getSetupConfiguration(state.settings || {});
        const activeServer = getActiveMediaServer(state.settings || {});
        const mediaCardTitle = document.getElementById('setup-check-plex-title');
        if (mediaCardTitle) {
          mediaCardTitle.textContent = `${activeServer.label} invites`;
        }
        adminSetupChecklist
          .querySelectorAll("[data-health-card='plex'] [data-health-open], [data-health-card='plex'] [data-health-test]")
          .forEach((button) => {
            if (button.hasAttribute('data-health-open')) {
              button.dataset.healthOpen = activeServer.id;
            } else {
              button.dataset.healthTest = activeServer.id;
              button.textContent = `Test ${activeServer.label}`;
            }
          });
        adminSetupChecklist.classList.remove('hidden');
        adminSetupChecklist.hidden = false;

        const healthStates = [
          renderSystemHealthCard(
            'app',
            setupCheckAppState,
            setup.appConfigured
          ),
          renderSystemHealthCard(
            'smtp',
            setupCheckEmailState,
            setup.smtpConfigured
          ),
          renderSystemHealthCard(
            'paypal',
            setupCheckPaypalState,
            setup.paypalConfigured
          ),
          renderSystemHealthCard(
            'plex',
            setupCheckPlexState,
            setup.plexConfigured,
            getActiveMediaServer(state.settings || {}).id
          ),
        ];

        const twoFactorReady = Boolean(
          state.adminTwoFactor && state.adminTwoFactor.enabled
        );
        const twoFactorCard = adminSetupChecklist.querySelector(
          "[data-health-card='two-factor']"
        );
        const twoFactorCopy = document.getElementById(
          'setup-check-two-factor-copy'
        );
        const twoFactorMeta = document.getElementById(
          'setup-check-two-factor-meta'
        );
        if (setupCheckTwoFactorState) {
          setupCheckTwoFactorState.dataset.status = twoFactorReady
            ? 'active'
            : 'pending';
          setupCheckTwoFactorState.textContent = twoFactorReady
            ? 'Protected'
            : 'Recommended';
        }
        if (twoFactorCard) {
          twoFactorCard.dataset.healthState = twoFactorReady
            ? 'verified'
            : 'saved';
        }
        if (twoFactorCopy) {
          twoFactorCopy.textContent = twoFactorReady
            ? 'Authenticator app 2FA is enabled for admin sign-in.'
            : 'Protect the workspace with an authenticator app and recovery codes.';
        }
        if (twoFactorMeta) {
          twoFactorMeta.textContent = twoFactorReady
            ? state.adminTwoFactor.setupCompletedAt
              ? `Enabled ${formatDateTime(state.adminTwoFactor.setupCompletedAt)}`
              : '2FA is enabled'
            : '2FA is not enabled';
        }

        const readyCount =
          healthStates.filter((health) => health && health.ready).length +
          (twoFactorReady ? 1 : 0);
        const totalChecks = 5;
        const allReady = readyCount === totalChecks;
        const hasFailedCheck = healthStates.some(
          (health) => health && health.key === 'failed'
        );
        if (systemHealthReadyCount) {
          systemHealthReadyCount.textContent = `${readyCount} of ${totalChecks} ready`;
        }
        if (systemHealthOverallState) {
          systemHealthOverallState.dataset.status = allReady
            ? 'active'
            : hasFailedCheck
            ? 'failed'
            : 'pending';
          systemHealthOverallState.textContent = allReady
            ? 'All systems ready'
            : hasFailedCheck
            ? 'Action required'
            : readyCount > 0
            ? 'Setup in progress'
            : 'Setup required';
        }
        if (systemHealthProgress) {
          systemHealthProgress.setAttribute('aria-valuenow', String(readyCount));
        }
        if (systemHealthProgressFill) {
          systemHealthProgressFill.style.width = `${
            (readyCount / totalChecks) * 100
          }%`;
        }
        // Until setup is done, the checklist leads Overview and starts open.
        // Once everything is ready it drops to a compact strip at the bottom.
        adminSetupChecklist.dataset.complete = allReady ? 'true' : 'false';
        if (!systemHealthDisclosure.userSet) {
          setSystemHealthExpanded(!allReady && window.matchMedia('(min-width: 1180px)').matches);
        }
      }

      function setSystemHealthExpanded(expanded) {
        systemHealthDisclosure.expanded = Boolean(expanded);
        if (!systemHealthToggle || !systemHealthDetails) return;
        systemHealthDetails.hidden = !systemHealthDisclosure.expanded;
        systemHealthToggle.setAttribute(
          'aria-expanded',
          systemHealthDisclosure.expanded ? 'true' : 'false'
        );
        systemHealthToggle.textContent = systemHealthDisclosure.expanded
          ? 'Hide details'
          : 'View details';
      }

      async function loadSupportRequests(options = {}) {
        if (!state.authenticated) {
          return false;
        }
        const { silent = false } = options;
        const query = state.support.includeResolved ? '?includeResolved=1' : '';
        const hadLoaded = state.support.loaded;
        if (supportPanel) supportPanel.setAttribute('aria-busy', 'true');
        if (!silent) {
          renderSupportPanel();
        }
        try {
          const response = await api(`/api/admin/support${query}`);
          const threads = Array.isArray(response.threads) ? response.threads : [];
          state.support.threads = threads;
          if (
            !threads.some((thread) => thread.request && thread.request.id === state.support.activeThreadId)
          ) {
            state.support.activeThreadId = threads.length > 0 ? threads[0].request.id : null;
          }
          state.support.error = '';
          state.support.loaded = true;
          renderSupportPanel();
          return true;
        } catch (err) {
          console.error('Failed to load support requests', err);
          state.support.loaded = true;
          setSupportError(`${err.message || 'Unable to refresh support.'} ${hadLoaded ? 'Previously loaded conversations are still shown.' : 'Use Refresh to try again.'}`);
          renderSupportPanel();
          return false;
        } finally {
          if (supportPanel) supportPanel.setAttribute('aria-busy', 'false');
        }
      }

      function formatSupportPayload({ subject, message }) {
        return {
          subject: subject ? subject.trim() : '',
          message: message ? message.trim() : '',
        };
      }

      function render() {
        const loadError = document.getElementById('workspace-load-error');
        if (loadError) {
          loadError.hidden = !state.authenticated || !dashboardLoadError;
          document.getElementById('workspace-load-error-message').textContent = dashboardLoadError;
        }
        if (!state.authenticated) supportDrafts.clear();
        renderAdminAccountPanel();
        renderProspectSharePanel();
        renderShareLinks();
        const shouldShowLoadingGate =
          initialSessionValidationPending || state.workspaceLoading;
        if (loadingGate) {
          loadingGate.classList.toggle('hidden', !shouldShowLoadingGate);
        }
        if (loadingGateMessage) {
          loadingGateMessage.textContent = initialSessionValidationPending
            ? 'Validating configuration and loading the admin workspace...'
            : state.workspaceLoadingMessage || 'Loading the admin workspace...';
        }
        if (state.workspaceLoading) {
          if (loginPageWrapper) {
            loginPageWrapper.classList.add('hidden');
          }
          loginPanel.classList.add('hidden');
          dashboard.classList.add('hidden');
          logoutButton.classList.add('hidden');
          placeThemeToggle(false);
          if (prospectShareModal) {
            prospectShareModal.hidden = true;
          }
          return;
        }
        if (state.authenticated) {
          showLoginPasswordForm();
          if (loginPageWrapper) {
            loginPageWrapper.classList.add('hidden');
          }
          loginPanel.classList.add('hidden');
          dashboard.classList.remove('hidden');
          logoutButton.classList.remove('hidden');
          placeThemeToggle(true);
          setLoginStatus('', '');
          renderSubscribers();
          renderEvents();
          renderSettings();
          renderSetupChecklist();
          renderSupportPanel();
        } else {
          if (loginPageWrapper) {
            loginPageWrapper.classList.remove('hidden');
          }
          loginPanel.classList.remove('hidden');
          dashboard.classList.add('hidden');
          logoutButton.classList.add('hidden');
          placeThemeToggle(false);
          updateIntegrationBadge(null);
          updateSupportBadge();
          setLoginStatus('', '');
          if (state.twoFactorPending) {
            showLoginTotpForm();
          } else {
            showLoginPasswordForm();
          }
          if (
            loginUsernameInput &&
            !(
              state.adminOnboarding &&
              state.adminOnboarding.adminSetupRequired
            ) &&
            document.activeElement !== loginUsernameInput
          ) {
            loginUsernameInput.value = state.adminUsername || '';
          }
          if (
            adminSetupUsernameInput &&
            state.adminOnboarding &&
            state.adminOnboarding.adminSetupRequired &&
            document.activeElement !== adminSetupUsernameInput
          ) {
            adminSetupUsernameInput.value = state.adminUsername || '';
          }
          if (prospectShareModal) {
            prospectShareModal.hidden = true;
            document.body.style.overflow = '';
          }
        }
        applyActiveDashboardView();
      }

      function setFormStatus(form, message, stateAttr = '') {
        if (!form) {
          return;
        }
        const statusEl = form.querySelector('.form-status');
        if (!statusEl) {
          return;
        }
        statusEl.textContent = message;
        if (stateAttr) {
          statusEl.dataset.state = stateAttr;
        } else {
          delete statusEl.dataset.state;
        }
        if (stateAttr !== 'success') {
          const existing = statusClearTimers.get(form);
          if (existing) {
            clearTimeout(existing);
            statusClearTimers.delete(form);
          }
        }
      }

      function scheduleStatusClear(form, delay = 3000) {
        if (!form) {
          return;
        }
        const existing = statusClearTimers.get(form);
        if (existing) {
          clearTimeout(existing);
        }
        const timer = setTimeout(() => {
          const statusEl = form.querySelector('.form-status');
          if (statusEl && statusEl.dataset.state === 'success') {
            statusEl.textContent = '';
            delete statusEl.dataset.state;
          }
          statusClearTimers.delete(form);
        }, delay);
        statusClearTimers.set(form, timer);
      }

      function showDashboardToast(message, stateAttr = 'success', duration = 4000) {
        if (!dashboardToast) {
          return;
        }

        if (toastTimerId) {
          clearTimeout(toastTimerId);
          toastTimerId = null;
        }

        if (!message) {
          dashboardToast.classList.remove('toast-visible');
          dashboardToast.classList.add('toast-exit');
          setTimeout(() => {
            dashboardToast.textContent = '';
            dashboardToast.hidden = true;
            dashboardToast.classList.remove('toast-exit');
            delete dashboardToast.dataset.state;
          }, 350);
          return;
        }

        dashboardToast.textContent = message;
        if (stateAttr) {
          dashboardToast.dataset.state = stateAttr;
        } else {
          delete dashboardToast.dataset.state;
        }
        dashboardToast.hidden = false;
        dashboardToast.classList.remove('toast-exit');
        requestAnimationFrame(() => {
          dashboardToast.classList.add('toast-visible');
        });

        toastTimerId = setTimeout(() => {
          dashboardToast.classList.remove('toast-visible');
          dashboardToast.classList.add('toast-exit');
          setTimeout(() => {
            dashboardToast.textContent = '';
            dashboardToast.hidden = true;
            dashboardToast.classList.remove('toast-exit');
            delete dashboardToast.dataset.state;
            toastTimerId = null;
          }, 350);
        }, duration);
      }

      async function copyTextToClipboard(text) {
        const value = typeof text === 'string' ? text.trim() : '';
        if (!value) {
          return false;
        }

        if (navigator.clipboard && navigator.clipboard.writeText) {
          try {
            await navigator.clipboard.writeText(value);
            return true;
          } catch (err) {
            console.warn('Clipboard copy failed', err);
          }
        }

        const helper = document.createElement('textarea');
        helper.value = value;
        helper.setAttribute('readonly', 'readonly');
        helper.style.position = 'fixed';
        helper.style.top = '-9999px';
        helper.style.opacity = '0';
        document.body.appendChild(helper);
        helper.select();
        helper.setSelectionRange(0, helper.value.length);

        let copied = false;
        try {
          copied = document.execCommand('copy');
        } catch (err) {
          copied = false;
        } finally {
          document.body.removeChild(helper);
        }

        return copied;
      }

      async function copyShareUrlWithFeedback(shareUrl, successMessage) {
        if (!shareUrl) {
          showDashboardToast('Unable to determine setup link URL.', 'error');
          return false;
        }

        const copied = await copyTextToClipboard(shareUrl);
        if (copied) {
          showDashboardToast(successMessage, 'success');
          return true;
        }

        showDashboardToast(`Copy this setup link manually: ${shareUrl}`, 'info', 8000);
        return false;
      }

      function getFormPayload(form) {
        const payload = {};
        form.querySelectorAll('[name]').forEach((input) => {
          if (input.dataset && input.dataset.transient === 'true') {
            return;
          }
          if (input.type === 'checkbox') {
            payload[input.name] = input.checked;
          } else {
            payload[input.name] = input.value;
          }
        });
        return payload;
      }

      const ANNOUNCEMENT_TONE_LABELS = {
        info: 'Information',
        success: 'Success',
        warning: 'Warning',
        danger: 'Alert',
        neutral: 'Neutral',
      };

      function normalizeAnnouncementPreview(values) {
        const payload = values && typeof values === 'object' ? values : {};
        const enabled = payload.bannerEnabled === true || payload.bannerEnabled === 'true';
        const dismissible =
          payload.bannerDismissible === true || payload.bannerDismissible === 'true';
        const ctaEnabled =
          payload.bannerCtaEnabled === true || payload.bannerCtaEnabled === 'true';
        const toneRaw = typeof payload.bannerTone === 'string'
          ? payload.bannerTone.trim().toLowerCase()
          : '';
        const tone = Object.prototype.hasOwnProperty.call(
          ANNOUNCEMENT_TONE_LABELS,
          toneRaw
        )
          ? toneRaw
          : 'info';
        const title = typeof payload.bannerTitle === 'string'
          ? payload.bannerTitle.trim()
          : '';
        const body = typeof payload.bannerBody === 'string'
          ? payload.bannerBody.trim()
          : '';
        const ctaLabel = typeof payload.bannerCtaLabel === 'string'
          ? payload.bannerCtaLabel.trim()
          : '';
        const ctaUrl = typeof payload.bannerCtaUrl === 'string'
          ? payload.bannerCtaUrl.trim()
          : '';
        const ctaOpenInNewTab =
          payload.bannerCtaOpenInNewTab === true ||
          payload.bannerCtaOpenInNewTab === 'true';

        return {
          enabled,
          tone,
          title,
          body,
          dismissible,
          cta:
            enabled && ctaEnabled && ctaLabel && ctaUrl
              ? { label: ctaLabel, url: ctaUrl, openInNewTab: ctaOpenInNewTab }
              : null,
        };
      }

      function renderAnnouncementPreview() {
        if (!announcementPreview) {
          return;
        }
        const values = announcementsForm ? getFormPayload(announcementsForm) : {};
        const preview = normalizeAnnouncementPreview(values);

        if (announcementEmailButton) {
          announcementEmailButton.disabled = !(preview.title && preview.body);
        }

        if (announcementPreviewBanner) {
          announcementPreviewBanner.dataset.tone = preview.tone;
        }

        if (!preview.enabled) {
          if (announcementPreviewBanner) {
            announcementPreviewBanner.hidden = true;
          }
          if (announcementPreviewEmpty) {
            announcementPreviewEmpty.hidden = false;
          }
          return;
        }

        if (announcementPreviewEmpty) {
          announcementPreviewEmpty.hidden = true;
        }
        if (announcementPreviewBanner) {
          announcementPreviewBanner.hidden = false;
        }
        if (announcementPreviewChip) {
          const label = ANNOUNCEMENT_TONE_LABELS[preview.tone] || 'Information';
          announcementPreviewChip.textContent = label;
        }
        if (announcementPreviewTitle) {
          announcementPreviewTitle.textContent = preview.title || 'Add a banner title';
        }
        if (announcementPreviewBody) {
          announcementPreviewBody.textContent =
            preview.body || 'Write a short message to show subscribers on the dashboard.';
        }
        if (announcementPreviewDismiss) {
          announcementPreviewDismiss.hidden = !preview.dismissible;
          if (preview.dismissible) {
            announcementPreviewDismiss.dataset.interactive = 'true';
          } else {
            delete announcementPreviewDismiss.dataset.interactive;
          }
        }
        if (announcementPreviewCta) {
          if (preview.cta) {
            announcementPreviewCta.hidden = false;
            announcementPreviewCta.textContent = preview.cta.label;
          } else {
            announcementPreviewCta.hidden = true;
            announcementPreviewCta.textContent = '';
          }
        }
      }

      if (announcementsForm) {
        announcementsForm.addEventListener('input', renderAnnouncementPreview);
        announcementsForm.addEventListener('change', renderAnnouncementPreview);
      }

      function renderSettings() {
        if (settingsForms.length === 0) {
          return;
        }
        if (settingsPanel) {
          settingsPanel.hidden = Boolean(state.authenticated && !state.settings);
        }
        if (state.settings) {
          if (
            state.settings.app &&
            window.MemberHubBranding &&
            typeof window.MemberHubBranding.update === 'function'
          ) {
            window.MemberHubBranding.update(state.settings.app);
          }
          settingsForms.forEach((form) => {
            if (form.dataset && form.dataset.dirty === 'true') {
              return;
            }
            const group = form.dataset.group;
            const values = group && state.settings ? state.settings[group] : null;
            form.querySelectorAll('[name]').forEach((input) => {
              if (input.dataset && input.dataset.transient === 'true') {
                return;
              }
              if (input.type === 'checkbox') {
                input.checked = Boolean(values && values[input.name]);
              } else {
                const rawValue = values ? values[input.name] : '';
                input.value = rawValue == null ? '' : String(rawValue);
              }
            });
          });
        }
        renderMediaServerForms();
        applyServerNameToStaticText();
        renderPaypalPlan();
        renderAnnouncementPreview();
        renderServiceSummary();
        renderSetupChecklist();
      }

      function renderPaypalPlan() {
        if (!paypalPlanSection || !paypalPlanBody) {
          return;
        }

        if (paypalPlanManageLink) {
          if (state.paypalPlanManageUrl) {
            paypalPlanManageLink.href = state.paypalPlanManageUrl;
            paypalPlanManageLink.hidden = false;
          } else {
            paypalPlanManageLink.hidden = true;
          }
        }

        if (state.paypalPlanLoading) {
          paypalPlanBody.classList.remove('empty');
          paypalPlanBody.innerHTML =
            '<p class="plan-loading">Loading PayPal plan details...</p>';
          return;
        }

        if (state.paypalPlanError) {
          paypalPlanBody.classList.remove('empty');
          paypalPlanBody.innerHTML = `<p class="plan-error">${escapeHtml(
            state.paypalPlanError
          )}</p>`;
          return;
        }

        if (!state.paypalPlan) {
          paypalPlanBody.classList.add('empty');
          paypalPlanBody.innerHTML =
            '<p>No PayPal subscription plan has been generated yet.</p>';
          if (paypalPlanManageLink) {
            paypalPlanManageLink.hidden = true;
          }
          return;
        }

        paypalPlanBody.classList.remove('empty');
        paypalPlanBody.innerHTML = buildPaypalPlanDetails(
          state.paypalPlan,
          state.paypalProduct
        );
      }

      function openProspectShareModal(trigger = null) {
        if (!prospectShareModal || !state.authenticated) {
          return;
        }
        if (trigger) {
          lastProspectShareTrigger = trigger;
        }
        prospectShareModal.hidden = false;
        document.body.style.overflow = 'hidden';
        const preferredFocusTarget =
          prospectShareForm &&
          (prospectShareForm.querySelector('[name="email"]') ||
            prospectShareForm.querySelector('button[type="submit"]'));
        if (window.MemberHubA11y) {
          window.MemberHubA11y.activateDialog(
            prospectShareModal,
            preferredFocusTarget
          );
        } else if (preferredFocusTarget) {
          window.requestAnimationFrame(() => preferredFocusTarget.focus());
        }
      }

      function closeProspectShareModal() {
        if (!prospectShareModal || prospectShareModal.hidden) {
          return;
        }
        prospectShareModal.hidden = true;
        document.body.style.overflow = '';
        if (window.MemberHubA11y) {
          window.MemberHubA11y.deactivateDialog(prospectShareModal);
        } else if (lastProspectShareTrigger && typeof lastProspectShareTrigger.focus === 'function') {
          lastProspectShareTrigger.focus();
        }
      }

      function renderProspectSharePanel() {
        if (!prospectShareModal) {
          return;
        }

        if (!state.authenticated) {
          prospectShareModal.hidden = true;
          document.body.style.overflow = '';
          if (prospectShareOpen) {
            prospectShareOpen.disabled = true;
          }
          if (prospectShareResult) {
            prospectShareResult.classList.add('hidden');
          }
          if (prospectShareCopy) {
            prospectShareCopy.disabled = true;
          }
          if (prospectShareRegenerate) {
            prospectShareRegenerate.disabled = true;
          }
          return;
        }

        if (prospectShareOpen) {
          prospectShareOpen.disabled = false;
        }

        const shareData = state.prospectShare || null;
        const prospect = shareData && shareData.prospect ? shareData.prospect : null;
        const donor = shareData && shareData.donor ? shareData.donor : null;
        const recipient = donor || prospect;
        const shareLink = shareData && shareData.shareLink ? shareData.shareLink : null;
        const shareUrl = buildShareUrl(shareLink);

        if (prospectShareUrl) {
          if (shareUrl) {
            prospectShareUrl.href = shareUrl;
            prospectShareUrl.textContent = shareUrl;
          } else {
            prospectShareUrl.removeAttribute('href');
            prospectShareUrl.textContent = '';
          }
        }

        if (prospectShareNote) {
          prospectShareNote.textContent =
            prospect && prospect.note
              ? `Note: ${prospect.note}`
              : donor && donor.courtesyAccess
              ? 'Courtesy access is enabled. Optional PayPal support will be presented quietly.'
              : '';
        }

        if (prospectShareSummary) {
          const summaryParts = [];
          if (recipient && recipient.name) {
            summaryParts.push(recipient.name);
          }
          if (recipient && recipient.email) {
            summaryParts.push(recipient.email);
          }
          if (shareUrl) {
            prospectShareSummary.textContent =
              summaryParts.length > 0
                ? `Link ready for ${summaryParts.join(' · ')}`
                : 'Share this link with your prospective supporter.';
          } else if (summaryParts.length > 0) {
            prospectShareSummary.textContent = `Preparing link for ${summaryParts.join(
              ' · '
            )}`;
          } else {
            prospectShareSummary.textContent = '';
          }
        }

        if (!shareUrl) {
          if (prospectShareResult) {
            prospectShareResult.classList.add('hidden');
          }
          if (prospectShareCopy) {
            prospectShareCopy.disabled = true;
          }
          if (prospectShareRegenerate) {
            prospectShareRegenerate.disabled = !(
              (prospect && prospect.id) ||
              (donor && donor.id)
            );
          }
          return;
        }

        if (prospectShareResult) {
          prospectShareResult.classList.remove('hidden');
        }
        if (prospectShareCopy) {
          prospectShareCopy.disabled = false;
        }
        if (prospectShareRegenerate) {
          prospectShareRegenerate.disabled = false;
        }
      }

      async function generateProspectShareLink({ regenerate = false } = {}) {
        if (!prospectShareForm) {
          return;
        }

        const submitButton = prospectShareForm.querySelector('button[type="submit"]');
        const previousDisabledState = submitButton ? submitButton.disabled : false;

        const formPayload = getFormPayload(prospectShareForm);
        const requestBody = {
          email: (formPayload.email || '').trim(),
          name: (formPayload.name || '').trim(),
          note: (formPayload.note || '').trim(),
          courtesyAccess: Boolean(formPayload.courtesyAccess),
        };

        const parsedProspectId = Number.parseInt(formPayload.prospectId, 10);
        if (Number.isFinite(parsedProspectId) && parsedProspectId > 0) {
          requestBody.prospectId = parsedProspectId;
        }
        const parsedDonorId = Number.parseInt(formPayload.donorId, 10);
        if (Number.isFinite(parsedDonorId) && parsedDonorId > 0) {
          requestBody.donorId = parsedDonorId;
        }
        if (regenerate) {
          requestBody.regenerate = true;
        }

        setFormStatus(
          prospectShareForm,
          regenerate
            ? 'Creating a fresh setup link...'
            : 'Creating setup link...',
          'info'
        );

        if (submitButton) {
          submitButton.disabled = true;
        }
        if (prospectShareRegenerate) {
          prospectShareRegenerate.disabled = true;
        }
        if (prospectShareCopy) {
          prospectShareCopy.disabled = true;
        }

        try {
          const response = await api('/api/admin/share-links/prospect', {
            method: 'POST',
            body: requestBody,
          });

          const prospect = response.prospect || null;
          const donor = response.donor || null;
          const shareLink = response.shareLink || null;
          state.prospectShare = { prospect, donor, shareLink };
          const recipient = donor || prospect;

          if (prospectShareForm) {
            const emailInput = prospectShareForm.querySelector('[name="email"]');
            if (emailInput) {
              emailInput.value = recipient && recipient.email ? recipient.email : '';
            }
            const nameInput = prospectShareForm.querySelector('[name="name"]');
            if (nameInput) {
              nameInput.value = recipient && recipient.name ? recipient.name : '';
            }
            const noteInput = prospectShareForm.querySelector('[name="note"]');
            if (noteInput) {
              noteInput.value = prospect && prospect.note ? prospect.note : '';
            }
            const idInput = prospectShareForm.querySelector('[name="prospectId"]');
            if (idInput) {
              idInput.value = prospect && prospect.id ? String(prospect.id) : '';
            }
            const donorIdInput = prospectShareForm.querySelector('[name="donorId"]');
            if (donorIdInput) {
              donorIdInput.value = donor && donor.id ? String(donor.id) : '';
            }
            const courtesyInput = prospectShareForm.querySelector(
              '[name="courtesyAccess"]'
            );
            if (courtesyInput) {
              courtesyInput.checked = Boolean(donor && donor.courtesyAccess);
            }
          }

          renderProspectSharePanel();

          await refreshShareLinks();
          renderShareLinks();

          const shareUrl = buildShareUrl(shareLink);
          let copied = false;
          if (shareUrl && navigator.clipboard && navigator.clipboard.writeText) {
            try {
              await navigator.clipboard.writeText(shareUrl);
              copied = true;
            } catch (err) {
              console.warn('Clipboard copy failed', err);
            }
          }

          setFormStatus(
            prospectShareForm,
            response.emailSent
              ? copied
                ? 'Setup email sent and link copied to clipboard!'
                : 'Setup email sent successfully.'
              : response.emailError
              ? `Setup link created, but email failed: ${response.emailError}`
              : copied
              ? 'Setup link copied to clipboard! No email address was provided.'
              : 'Setup link ready. No email address was provided.',
            response.emailError ? 'error' : 'success'
          );
          openProspectShareModal();
          scheduleStatusClear(prospectShareForm, 4000);
        } catch (err) {
          setFormStatus(prospectShareForm, err.message, 'error');
        } finally {
          if (submitButton) {
            submitButton.disabled = previousDisabledState;
          }
          const hasProspect = Boolean(
            state.prospectShare &&
              ((state.prospectShare.prospect &&
                state.prospectShare.prospect.id) ||
                (state.prospectShare.donor && state.prospectShare.donor.id))
          );
          const hasShareLink = Boolean(
            buildShareUrl(state.prospectShare && state.prospectShare.shareLink)
          );
          if (prospectShareRegenerate) {
            prospectShareRegenerate.disabled = !hasProspect;
          }
          if (prospectShareCopy) {
            prospectShareCopy.disabled = !hasShareLink;
          }
        }
      }

      function closePlexImportModal() {
        if (!plexImportModal || plexImportModal.hidden) return;
        plexImportModal.hidden = true;
        document.body.style.overflow = '';
        if (window.MemberHubA11y) {
          window.MemberHubA11y.deactivateDialog(plexImportModal);
        }
      }

      function renderPlexImportCandidates(candidates, linkedCount = 0) {
        if (!plexImportList) return;
        plexImportList.innerHTML = '';
        if (!Array.isArray(candidates) || candidates.length === 0) {
          const empty = document.createElement('p');
          empty.className = 'muted-text';
          empty.textContent = linkedCount
            ? `No unlinked ${serverName()} users found. ${linkedCount} existing user${linkedCount === 1 ? ' is' : 's are'} already connected or unavailable.`
            : `No eligible existing ${serverName()} users were found.`;
          plexImportList.appendChild(empty);
          return;
        }
        candidates.forEach((candidate, index) => {
          const row = document.createElement('label');
          row.className = 'checkbox-row plex-import-candidate';
          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.name = 'plexCandidate';
          checkbox.value = String(index);
          checkbox.dataset.email = candidate.email || '';
          checkbox.dataset.accountId = candidate.accountId || '';
          const copy = document.createElement('span');
          const title = document.createElement('strong');
          title.textContent = candidate.email || `Unknown ${serverName()} user`;
          const detail = document.createElement('span');
          detail.className = 'help';
          detail.textContent = candidate.accountId
            ? `${serverName()} account ${candidate.accountId}`
            : `${serverName()} account ID unavailable`;
          copy.append(title, detail);
          row.append(checkbox, copy);
          plexImportList.appendChild(row);
        });
        if (plexImportStatus) {
          plexImportStatus.textContent = linkedCount
            ? `${linkedCount} existing ${serverName()} user${linkedCount === 1 ? ' was' : 's were'} already linked or could not be imported.`
            : '';
        }
      }

      async function refreshPlexImportCandidates() {
        if (plexImportRefresh) plexImportRefresh.disabled = true;
        if (plexImportStatus) plexImportStatus.textContent = `Finding existing ${serverName()} users…`;
        try {
          const response = await api('/api/admin/plex/import-candidates');
          renderPlexImportCandidates(
            response.candidates || [],
            Number(response.linkedCount || 0)
          );
        } catch (err) {
          if (plexImportStatus) plexImportStatus.textContent = err.message;
          renderPlexImportCandidates([]);
        } finally {
          if (plexImportRefresh) plexImportRefresh.disabled = false;
        }
      }

      async function openPlexImportModal() {
        if (!plexImportModal || !state.authenticated) return;
        plexImportModal.hidden = false;
        document.body.style.overflow = 'hidden';
        if (window.MemberHubA11y) {
          window.MemberHubA11y.activateDialog(plexImportModal, plexImportRefresh);
        }
        await refreshPlexImportCandidates();
      }

      async function importSelectedPlexUsers() {
        if (!plexImportList) return;
        const selected = Array.from(
          plexImportList.querySelectorAll('input[name="plexCandidate"]:checked')
        ).map((checkbox) => ({
          email: checkbox.dataset.email || '',
          accountId: checkbox.dataset.accountId || '',
        }));
        if (!selected.length) {
          if (plexImportStatus) plexImportStatus.textContent = `Select at least one ${serverName()} user.`;
          return;
        }
        if (plexImportSubmit) plexImportSubmit.disabled = true;
        if (plexImportStatus) plexImportStatus.textContent = 'Importing selected users…';
        try {
          const response = await api('/api/admin/plex/import-candidates', {
            method: 'POST',
            body: {
              candidates: selected,
              sendEmail: Boolean(plexImportSendEmail && plexImportSendEmail.checked),
            },
          });
          if (plexImportResults) {
            plexImportResults.innerHTML = '';
            (response.imported || []).forEach((entry) => {
              const item = document.createElement('div');
              const label = document.createElement('strong');
              label.textContent =
                (entry.donor && (entry.donor.name || entry.donor.email)) ||
                'Imported member';
              const link = document.createElement('a');
              link.className = 'share-url';
              link.href = entry.setupUrl;
              link.target = '_blank';
              link.rel = 'noopener';
              link.textContent = entry.setupUrl;
              const delivery = document.createElement('span');
              delivery.className = 'share-output-meta';
              if (entry.emailSent) {
                delivery.textContent = 'Setup email sent.';
              } else if (entry.emailError) {
                delivery.textContent = `Setup email failed: ${entry.emailError}`;
              } else {
                delivery.textContent = 'Setup link created; email not requested.';
              }
              item.append(label, link, delivery);
              plexImportResults.appendChild(item);
            });
            plexImportResults.classList.toggle(
              'hidden',
              !(response.imported || []).length
            );
          }
          if (plexImportStatus) plexImportStatus.textContent = response.message || 'Import complete.';
          await loadDashboardData();
          await refreshPlexImportCandidates();
        } catch (err) {
          if (plexImportStatus) plexImportStatus.textContent = err.message;
        } finally {
          if (plexImportSubmit) plexImportSubmit.disabled = false;
        }
      }

      function applySettingsPayload(nextSettings) {
        const previousSettings = state.settings;
        state.settings = nextSettings;
        if (!previousSettings && !anySettingsFormDirty()) {
          clearSettingsFormDirtyFlags();
        }
        // Clear only neutral, in-progress messages. Success messages clear on
        // their own timer and errors stay until the admin acts, so a background
        // refresh never erases feedback the admin has not read yet.
        settingsForms.forEach((form) => {
          const statusEl = form.querySelector('.form-status');
          if (statusEl && !statusEl.dataset.state) {
            setFormStatus(form, '');
          }
        });
        renderSettings();
      }

      function applyPaypalPlanPayload(payload) {
        if (!payload) {
          state.paypalPlan = null;
          state.paypalProduct = null;
          state.paypalPlanManageUrl = '';
          state.paypalPlanError = '';
          state.paypalPlanLoading = false;
          return;
        }
        state.paypalPlan = payload.plan || null;
        state.paypalProduct = payload.product || null;
        state.paypalPlanManageUrl = payload.manageUrl || '';
        state.paypalPlanError = payload.error || '';
        state.paypalPlanLoading = false;
      }

      async function loadSettings() {
        if (!settingsPanel) {
          return;
        }
        try {
          const response = await api('/api/admin/settings');
          applySettingsPayload(response.settings || {});
        } catch (err) {
          console.error(err);
        }
      }

      async function loadPaypalPlan() {
        if (!paypalPlanSection) {
          return;
        }

        const paypalSettings =
          state.settings && state.settings.paypal ? state.settings.paypal : null;

        if (!paypalSettings || !paypalSettings.planId) {
          state.paypalPlan = null;
          state.paypalProduct = null;
          state.paypalPlanManageUrl = '';
          state.paypalPlanError = '';
          state.paypalPlanLoading = false;
          renderPaypalPlan();
          return;
        }

        state.paypalPlanLoading = true;
        state.paypalPlanError = '';
        renderPaypalPlan();

        try {
          const response = await api('/api/admin/settings/paypal/plan');
          applyPaypalPlanPayload({
            plan: response.plan || null,
            product: response.product || null,
            manageUrl: response.manageUrl || '',
            error: response.error || '',
          });
        } catch (err) {
          applyPaypalPlanPayload({
            plan: null,
            product: null,
            manageUrl: '',
            error: err.message || 'Unable to load PayPal plan details.',
          });
        } finally {
          state.paypalPlanLoading = false;
          renderPaypalPlan();
        }
      }

      // Master-detail donors view functions
      function getDonorAccessType(donor) {
        const status = (donor.status || 'pending').toLowerCase();
        if (donor.hadPreexistingAccess) {
          return { key: 'import', label: 'Plex import' };
        }
        if (donor.courtesyAccess) {
          return { key: 'courtesy', label: 'Courtesy' };
        }
        if (status === 'trial') {
          return { key: 'trial', label: 'Trial' };
        }
        if (status === 'active') {
          return { key: 'paid', label: 'Paid supporter' };
        }
        return { key: 'none', label: 'No current access' };
      }

      function getDonorDisplayStatus(donor) {
        const status = (donor.status || 'pending').toLowerCase();
        if (donor.courtesyAccess) {
          return {
            key: 'courtesy',
            label: 'Courtesy access',
            icon: 'shield-check',
          };
        }
        if (status === 'pending') {
          return {
            key: 'neutral',
            label: 'No access',
            icon: 'circle-minus',
          };
        }
        const displayStatuses = {
          active: { key: 'active', label: 'Paid access', icon: 'check-circle' },
          trial: { key: 'trial', label: 'Trial access', icon: 'timer' },
          suspended: { key: 'suspended', label: 'Suspended', icon: 'pause-circle' },
          cancelled: { key: 'cancelled', label: 'Cancelled', icon: 'x-circle' },
          canceled: { key: 'cancelled', label: 'Cancelled', icon: 'x-circle' },
          expired: { key: 'expired', label: 'Expired', icon: 'x-circle' },
          trial_expired: {
            key: 'expired',
            label: 'Trial expired',
            icon: 'x-circle',
          },
        };
        return (
          displayStatuses[status] || {
            key: 'neutral',
            label: status.replace(/_/g, ' '),
            icon: 'circle',
          }
        );
      }

      function renderDonorStatusPill(element, donor) {
        if (!element) {
          return;
        }
        const displayStatus = getDonorDisplayStatus(donor);
        const icon = document.createElement('i');
        icon.setAttribute('data-lucide', displayStatus.icon);
        icon.setAttribute('aria-hidden', 'true');
        const label = document.createElement('span');
        label.textContent = displayStatus.label;
        element.classList.add('donor-status-pill');
        element.dataset.status = displayStatus.key;
        element.replaceChildren(icon, label);
      }

      function getDonorSourceLabel(donor) {
        if (donor.hadPreexistingAccess) {
          return 'Plex import';
        }
        if (donor.courtesyAccess) {
          return 'Courtesy grant';
        }
        return '';
      }

      function formatCompactDateTime(value) {
        if (!value) {
          return 'Not available';
        }
        const normalized =
          typeof value === 'string' &&
          /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value.trim())
            ? `${value.trim().replace(' ', 'T')}Z`
            : value;
        const date = new Date(normalized);
        if (Number.isNaN(date.getTime())) {
          return String(value);
        }
        const options = {
          dateStyle: 'medium',
          timeStyle: 'short',
        };
        const timezone =
          typeof state.timezone === 'string' ? state.timezone.trim() : '';
        if (timezone) {
          options.timeZone = timezone;
        }
        try {
          return new Intl.DateTimeFormat(undefined, options).format(date);
        } catch (err) {
          delete options.timeZone;
          return new Intl.DateTimeFormat(undefined, options).format(date);
        }
      }

      function getReviewNotes(donor) {
        return window.MemberHubUIState ? window.MemberHubUIState.getSubscriberAttention(donor) : [];
      }

      function resetSubscriberFilters() {
        currentFilter = currentAccessFilter = currentReviewFilter = 'all';
        searchQuery = '';
        currentSort = 'updated-desc';
        currentDonorPage = 1;
        if (donorsSearchInput) donorsSearchInput.value = '';
        if (donorsStatusFilter) donorsStatusFilter.value = 'all';
        if (donorsAccessFilter) donorsAccessFilter.value = 'all';
        if (donorsReviewFilter) donorsReviewFilter.value = 'all';
        if (donorsSort) donorsSort.value = currentSort;
        renderDonorsList();
      }

      function getFilteredDonors() {
        const donors = Array.isArray(state.donors) ? state.donors : [];

        const filtered = donors.filter((donor) => {
          const status = (donor.status || 'pending').toLowerCase();
          const accessType = getDonorAccessType(donor).key;
          const review = getReviewNotes(donor);
          if (currentReviewFilter === 'attention' && !review.length) return false;
          if (!['all', 'attention'].includes(currentReviewFilter) && !review.some(note => note.category === currentReviewFilter)) return false;
          if (currentFilter !== 'all' && status !== currentFilter) {
            return false;
          }
          if (currentAccessFilter !== 'all' && accessType !== currentAccessFilter) {
            return false;
          }

          if (!searchQuery) {
            return true;
          }
          const query = searchQuery.toLowerCase();
          return [
            donor.name,
            donor.email,
            donor.subscriptionId,
            donor.plexEmail,
            donor.plexAccountId,
          ].some((value) => String(value || '').toLowerCase().includes(query));
        });

        const collator = new Intl.Collator(undefined, {
          numeric: true,
          sensitivity: 'base',
        });
        const statusOrder = {
          active: 0,
          trial: 1,
          pending: 2,
          suspended: 3,
          cancelled: 4,
          trial_expired: 5,
          expired: 6,
        };
        const timestamp = (value) => {
          const parsed = value ? new Date(value).getTime() : 0;
          return Number.isFinite(parsed) ? parsed : 0;
        };
        const compareName = (a, b) =>
          collator.compare(a.name || a.email || '', b.name || b.email || '');

        return filtered.sort((a, b) => {
          if (currentSort === 'attention-desc') {
            return (getReviewNotes(b)[0]?.rank || 0) - (getReviewNotes(a)[0]?.rank || 0) || compareName(a, b);
          }
          if (currentSort === 'created-desc') {
            return timestamp(b.createdAt) - timestamp(a.createdAt) || compareName(a, b);
          }
          if (currentSort === 'created-asc') {
            return timestamp(a.createdAt) - timestamp(b.createdAt) || compareName(a, b);
          }
          if (currentSort === 'name-asc') {
            return compareName(a, b);
          }
          if (currentSort === 'name-desc') {
            return compareName(b, a);
          }
          if (currentSort === 'access-asc') {
            const aStatus = (a.status || 'pending').toLowerCase();
            const bStatus = (b.status || 'pending').toLowerCase();
            return (
              (statusOrder[aStatus] ?? 99) - (statusOrder[bStatus] ?? 99) ||
              compareName(a, b)
            );
          }
          if (currentSort === 'type-asc') {
            return (
              collator.compare(
                getDonorAccessType(a).label,
                getDonorAccessType(b).label
              ) || compareName(a, b)
            );
          }
          return (
            timestamp(b.updatedAt || b.createdAt) -
              timestamp(a.updatedAt || a.createdAt) ||
            compareName(a, b)
          );
        });
      }

      function updateFilterCounts() {
        const donors = Array.isArray(state.donors) ? state.donors : [];
        const counts = {
          all: donors.length,
          active: 0,
          courtesy: 0,
          pending: 0,
          cancelled: 0,
          suspended: 0
        };

        donors.forEach(donor => {
          const status = (donor.status || 'pending').toLowerCase();
          if (donor.courtesyAccess) {
            counts.courtesy++;
          }
          if (counts.hasOwnProperty(status)) {
            counts[status]++;
          }
        });

        Object.keys(counts).forEach(filter => {
          const countElement = document.querySelector(`[data-count-for="${filter}"]`);
          if (countElement) {
            countElement.textContent = counts[filter];
          }
        });
      }

      function openOverviewDestination(target) {
        if (target === 'support') {
          supportQuery = '';
          if (supportSearch) supportSearch.value = '';
          setActiveDashboardView('support');
          renderSupportPanel();
        } else {
          resetSubscriberFilters();
          if (target === 'attention') {
            currentReviewFilter = 'attention';
            currentSort = 'attention-desc';
            donorsReviewFilter.value = currentReviewFilter;
            donorsSort.value = currentSort;
            renderDonorsList();
          }
          setActiveDashboardView('donors');
        }
        document.getElementById(`dashboard-tab-${target === 'support' ? 'support' : 'donors'}`).focus();
      }

      function renderOverview() {
        const attentionList = document.getElementById('overview-attention-list');
        if (!attentionList) return;
        const attention = (state.donors || []).map(donor => ({ donor, notes: getReviewNotes(donor) }))
          .filter(item => item.notes.length)
          .sort((a, b) => Math.max(...b.notes.map(note => note.rank)) - Math.max(...a.notes.map(note => note.rank)));
        const threads = (state.support.threads || []).filter(thread => thread && thread.request && !thread.request.resolved)
          .sort((a, b) => (Date.parse(a.request.updatedAt || a.request.createdAt) || 0) - (Date.parse(b.request.updatedAt || b.request.createdAt) || 0));
        const appendItem = (list, title, description, onClick) => {
          const li = document.createElement('li');
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'overview-item';
          const name = document.createElement('strong');
          name.textContent = title;
          const detail = document.createElement('span');
          detail.textContent = description;
          button.append(name, detail);
          button.addEventListener('click', onClick);
          li.append(button);
          list.append(li);
        };
        attentionList.replaceChildren();
        document.getElementById('overview-attention-count').textContent = attention.length;
        document.getElementById('overview-attention-empty').hidden = attention.length > 0;
        attention.slice(0, 5).forEach(({ donor, notes }) => appendItem(
          attentionList, donor.name || donor.email || `Subscriber #${donor.id}`,
          notes.map(note => note.label).join(' · '), () => {
            openOverviewDestination('attention');
            const index = getFilteredDonors().findIndex(item => String(item.id) === String(donor.id));
            currentDonorPage = Math.floor(Math.max(0, index) / donorsPerPage) + 1;
            renderDonorsList();
            selectDonor(donor.id);
          }
        ));
        const supportList = document.getElementById('overview-support-list');
        supportList.replaceChildren();
        document.getElementById('overview-support-count').textContent = state.support.error ? '—' : threads.length;
        document.getElementById('overview-support-empty').hidden = threads.length > 0 || Boolean(state.support.error) || !state.support.loaded;
        const error = document.getElementById('overview-support-error');
        error.hidden = !state.support.error;
        error.textContent = state.support.error ? 'Support could not be refreshed. Previously loaded conversations may be shown. Open the inbox to retry.' : '';
        threads.slice(0, 5).forEach(thread => appendItem(
          supportList, thread.request.subject || `Request #${thread.request.id}`,
          `${thread.request.donorDisplayName || thread.request.donorName || thread.request.donorEmail || 'Subscriber'} · ${formatDateTime(thread.request.updatedAt || thread.request.createdAt)}`,
          () => {
            state.support.activeThreadId = thread.request.id;
            openOverviewDestination('support');
          }
        ));
      }

      function renderAdminMetrics() {
        renderOverview();
        const donors = Array.isArray(state.donors) ? state.donors : [];
        const openSupportCount = Array.isArray(state.support && state.support.threads)
          ? state.support.threads.filter(
              (thread) => thread && thread.request && !thread.request.resolved
            ).length
          : 0;
        const activeCount = donors.filter((donor) => {
          const status = (donor.status || '').toLowerCase();
          return status === 'active' || status === 'trial' || Boolean(donor.courtesyAccess);
        }).length;
        const plexSharedCount = donors.filter(
          (donor) => donor && (donor.plexShareState === 'shared' || donor.plexShared)
        ).length;
        const needsInviteCount = donors.filter((donor) => donor && donor.needsPlexInvite).length;
        const attentionCount = donors.filter(donor => getReviewNotes(donor).length > 0).length;

        const setMetric = (id, value) => {
          const el = document.getElementById(id);
          if (el) {
            el.textContent = String(value);
          }
        };
        const setNote = (id, text) => {
          const el = document.getElementById(id);
          if (el) {
            el.textContent = text;
          }
        };

        setMetric('metric-active-subscribers', activeCount);
        setMetric('metric-plex-shared', plexSharedCount);
        setMetric('metric-needs-attention', attentionCount);
        setMetric('metric-open-support', openSupportCount);
        setNote(
          'metric-active-note',
          activeCount === 1 ? '1 supporter can stream' : `${activeCount} supporters can stream`
        );
        setNote(
          'metric-plex-note',
          plexSharedCount === donors.length && donors.length > 0
            ? `Everyone is matched in ${serverName()}`
            : `${needsInviteCount} invite${needsInviteCount === 1 ? '' : 's'} to send`
        );
        setNote(
          'metric-attention-note',
          attentionCount
            ? `${attentionCount} account${attentionCount === 1 ? '' : 's'} to review`
            : 'Everything calm'
        );
        setNote(
          'metric-support-note',
          openSupportCount === 1 ? '1 open request' : `${openSupportCount} open requests`
        );
      }

      function renderDonorsList() {
        const filterCount = document.getElementById('subscriber-filter-count');
        if (filterCount) {
          const count = [donorsStatusFilter, donorsAccessFilter].filter(
            input => input && input.value !== 'all'
          ).length;
          const customSort = document.getElementById('donors-sort').value !== 'updated-desc';
          const labels = [count ? `${count} active` : '', customSort ? 'custom sort' : ''].filter(Boolean);
          filterCount.textContent = labels.length ? `(${labels.join(', ')})` : '';
        }
        if (!donorsList) return;

        const filteredDonors = getFilteredDonors();
        const totalPages = Math.max(
          1,
          Math.ceil(filteredDonors.length / donorsPerPage)
        );
        currentDonorPage = Math.min(Math.max(currentDonorPage, 1), totalPages);
        const pageStart = (currentDonorPage - 1) * donorsPerPage;
        const pageDonors = filteredDonors.slice(
          pageStart,
          pageStart + donorsPerPage
        );
        donorsList.innerHTML = '';
        const reviewSummary = document.getElementById('subscriber-review-summary');
        if (reviewSummary) reviewSummary.textContent = `${filteredDonors.length} result${filteredDonors.length === 1 ? '' : 's'}`;
        if (selectedDonorId && !pageDonors.some(donor => String(donor.id) === String(selectedDonorId))) closeDonorDetailModal();

        if (subscriberPageSummary) {
          subscriberPageSummary.textContent = filteredDonors.length
            ? `Showing ${pageStart + 1}–${Math.min(
                pageStart + donorsPerPage,
                filteredDonors.length
              )} of ${filteredDonors.length} subscriber${
                filteredDonors.length === 1 ? '' : 's'
              }`
            : 'No subscribers';
        }
        if (subscriberPageNumber) {
          subscriberPageNumber.textContent = `Page ${currentDonorPage} of ${totalPages}`;
        }
        if (subscriberPageInput) {
          subscriberPageInput.max = String(totalPages);
          subscriberPageInput.value = String(currentDonorPage);
          subscriberPageInput.disabled = !filteredDonors.length;
        }
        if (subscriberPageTotal) subscriberPageTotal.textContent = `of ${totalPages}`;
        const pageGo = document.querySelector('#subscriber-page-form button');
        if (pageGo) pageGo.disabled = !filteredDonors.length;
        subscriberPageButtons.forEach(button => {
          const back = ['first', 'previous'].includes(button.dataset.subscriberPage);
          button.disabled = !filteredDonors.length || (back ? currentDonorPage <= 1 : currentDonorPage >= totalPages);
        });
        donorsList.scrollTop = 0;

        if (pageDonors.length === 0) {
          const emptyMessage = document.createElement('div');
          emptyMessage.className = 'subscriber-list-empty';
          const hasSubscribers = Array.isArray(state.donors) && state.donors.length > 0;
          emptyMessage.innerHTML = hasSubscribers
            ? '<strong>No subscribers match this view</strong><span>Try a different search or reset the filters to see your community.</span>'
            : `<strong>Your community starts here</strong><span>Invite a supporter or import existing ${serverName()} users using the actions above.</span>`;
          if (hasSubscribers) {
            const reset = document.createElement('button');
            reset.type = 'button';
            reset.className = 'secondary';
            reset.textContent = 'Reset filters';
            reset.addEventListener('click', resetSubscriberFilters);
            emptyMessage.appendChild(reset);
          }
          donorsList.appendChild(emptyMessage);
          return;
        }

        const template = document.getElementById('donor-card');
        pageDonors.forEach((donor) => {
          const clone = template.content.cloneNode(true);
          const card = clone.querySelector('.donor-card');
          card.dataset.donorId = donor.id;
          const selected = String(selectedDonorId) === String(donor.id);
          card.classList.toggle('selected', selected);
          card.setAttribute('aria-expanded', String(selected));
          card.setAttribute('aria-controls', 'donor-detail-modal');
          card.setAttribute('aria-haspopup', detailDesktop.matches ? 'false' : 'dialog');

          const nameEl = clone.querySelector('.donor-card-name');
          const emailEl = clone.querySelector('.donor-card-email');
          const statusEl = clone.querySelector('.donor-card-status');
          const metaEl = clone.querySelector('.donor-card-meta');
          const sourceEl = clone.querySelector('.donor-card-source');
          const setupStateEl = clone.querySelector('.donor-card-setup-state');
          const updatedEl = clone.querySelector('.donor-card-updated');

          nameEl.textContent = donor.name || donor.email || 'Unknown';
          emailEl.textContent = donor.email || 'No email';

          const status = (donor.status || 'pending').toLowerCase();
          card.dataset.status = status;
          renderDonorStatusPill(statusEl, donor);

          const sourceLabel = getDonorSourceLabel(donor);
          // "Plex import" names where the member came from, not the active server.
          sourceEl.dataset.keepServerName = '';
          sourceEl.textContent = sourceLabel;
          sourceEl.hidden = !sourceLabel;
          setupStateEl.textContent = donor.hasPassword ? '' : 'Setup required';
          setupStateEl.hidden = Boolean(donor.hasPassword);
          setupStateEl.dataset.setupState = 'required';
          metaEl.hidden = !sourceLabel && Boolean(donor.hasPassword);
          const notes = getReviewNotes(donor);
          if (notes.length) {
            if (notes.some(note => note.category === 'setup')) {
              setupStateEl.hidden = true;
              metaEl.hidden = !sourceLabel;
            }
            const review = document.createElement('span');
            review.className = 'donor-card-review';
            review.dataset.category = notes[0].category;
            review.textContent = notes[0].label;
            review.title = notes.map(note => note.label).join(' · ');
            clone.querySelector('.donor-card-info').appendChild(review);
          }
          const modifiedAt = donor.updatedAt || donor.createdAt || '';
          updatedEl.textContent = formatCompactDateTime(modifiedAt);
          updatedEl.title = modifiedAt ? formatDateTime(modifiedAt) : '';
          card.setAttribute(
            'aria-label',
            `Manage ${nameEl.textContent}, ${statusEl.textContent}${
              donor.hasPassword ? '' : ', setup required'
            }${sourceLabel ? `, ${sourceLabel}` : ''}`
          );

          card.addEventListener('click', () => selectDonor(donor.id));
          card.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && detailDesktop.matches) closeDonorDetailModal();
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              selectDonor(donor.id);
              if (detailDesktop.matches && donorDetailClose) donorDetailClose.focus({ preventScroll: true });
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const cards = Array.from(document.querySelectorAll('.donor-card'));
              const currentIndex = cards.indexOf(card);
              let nextIndex = currentIndex;

              if (e.key === 'ArrowDown' && currentIndex < cards.length - 1) {
                nextIndex = currentIndex + 1;
              } else if (e.key === 'ArrowUp' && currentIndex > 0) {
                nextIndex = currentIndex - 1;
              }

              if (nextIndex !== currentIndex) {
                cards[nextIndex].focus();
              }
            }
          });

          donorsList.appendChild(clone);
        });

        if (typeof lucide !== 'undefined') {
          lucide.createIcons();
        }
      }

      function syncDonorDetailMode() {
        if (!donorDetailModal || !donorsLayout) return;
        const inline = detailDesktop.matches;
        donorDetailModal.dataset.mode = inline ? 'inline' : 'dialog';
        donorDetailModal.setAttribute('role', inline ? 'region' : 'dialog');
        if (inline) donorDetailModal.removeAttribute('aria-modal');
        else donorDetailModal.setAttribute('aria-modal', 'true');
        const parent = inline ? donorsLayout : document.body;
        if (donorDetailModal.parentElement !== parent) parent.appendChild(donorDetailModal);
        const visible = !donorDetailModal.hidden;
        donorsLayout.classList.toggle('has-detail', visible && inline);
        if (detailPlaceholder) detailPlaceholder.hidden = visible;
        document.documentElement.classList.toggle('donor-detail-modal-open', visible && !inline);
        document.body.style.overflow = visible && !inline ? 'hidden' : '';
      }

      function openDonorDetailModal() {
        if (!donorDetailModal || !donorDetail) {
          return;
        }
        // Reuse the same controls in a desktop pane or a viewport-level dialog.
        // syncDonorDetailMode moves the container and updates its semantics.
        const wasHidden = donorDetailModal.hidden;
        // The dialog is reused between subscribers. Mobile browsers retain the
        // scroll position of the inner scroller while it is hidden, which can
        // otherwise reopen the next subscriber at the empty bottom of the panel.
        const resetDialogScroll = () => {
          donorDetail.scrollTop = 0;
          donorDetail.scrollLeft = 0;
        };
        resetDialogScroll();
        donorDetailModal.hidden = false;
        donorDetail.hidden = false;
        syncDonorDetailMode();
        if (detailDesktop.matches) {
          return;
        }
        document.documentElement.classList.add('donor-detail-modal-open');
        document.body.style.overflow = 'hidden';
        if (
          wasHidden &&
          window.MemberHubA11y &&
          typeof window.MemberHubA11y.activateDialog === 'function'
        ) {
          window.MemberHubA11y.activateDialog(
            donorDetailModal,
            donorDetailClose || donorDetail
          );
        }
        // Focus restoration and sticky headers can adjust a reused scroller on
        // the next frame. Reset again after those focus callbacks have settled.
        window.requestAnimationFrame(() => {
          resetDialogScroll();
          // iOS Safari can finish its focus-driven scroll adjustment one frame
          // later than Chromium. Reset once more after that adjustment.
          window.requestAnimationFrame(resetDialogScroll);
        });
      }

      function closeDonorDetailModal({ preserveSelection = false } = {}) {
        const donorIdToRestore = selectedDonorId;
        if (!donorDetailModal || donorDetailModal.hidden) {
          if (!preserveSelection) {
            selectedDonorId = null;
          }
          return;
        }
        donorDetailModal.hidden = true;
        syncDonorDetailMode();
        forgetDonorLibraries();
        if (donorDetail) {
          donorDetail.hidden = true;
        }
        document.documentElement.classList.remove('donor-detail-modal-open');
        document.body.style.overflow = '';
        if (!preserveSelection) {
          selectedDonorId = null;
          document
            .querySelectorAll('.donor-card.selected')
            .forEach((card) => {
              card.classList.remove('selected');
              card.setAttribute('aria-expanded', 'false');
            });
        }
        if (
          window.MemberHubA11y &&
          typeof window.MemberHubA11y.deactivateDialog === 'function'
        ) {
          window.MemberHubA11y.deactivateDialog(donorDetailModal);
        }
        if (!preserveSelection && donorIdToRestore) {
          const returnCard = document.querySelector(
            `.donor-card[data-donor-id="${String(donorIdToRestore)}"]`
          );
          if (returnCard) {
            window.requestAnimationFrame(() => returnCard.focus());
          }
        }
      }

      function selectDonor(donorId) {
        selectedDonorId = donorId;
        const donors = Array.isArray(state.donors) ? state.donors : [];
        const donor = donors.find(d => String(d.id) === String(donorId));

        if (!donor) {
          selectedDonorId = null;
          renderDonorsList();
          showDonorsEmptyState();
          return;
        }

        // Update selected state in list
        document.querySelectorAll('.donor-card').forEach(card => {
          card.setAttribute('aria-expanded', String(String(card.dataset.donorId) === String(donorId)));
          if (String(card.dataset.donorId) === String(donorId)) {
            card.classList.add('selected');
          } else {
            card.classList.remove('selected');
          }
        });

        renderDonorDetail(donor);
        openDonorDetailModal();
      }

      function renderDonorDetail(donor) {
        if (!donorDetail) return;

        donorDetail.hidden = false;
        if (donorsEmptyState) {
          donorsEmptyState.hidden = true;
        }

        // Header
        if (donorDetailName) {
          donorDetailName.textContent = donor.name || donor.email || 'Unknown';
        }
        const emailHeaderEl = document.getElementById('donor-detail-email-header');
        if (emailHeaderEl) {
          emailHeaderEl.textContent = donor.email || '';
        }
        if (donorDetailStatus) {
          renderDonorStatusPill(donorDetailStatus, donor);
        }

        // Payment card
        if (donorDetailAmount) {
          donorDetailAmount.textContent = formatAmount(donor);
        }
        if (donorDetailLastPayment) {
          donorDetailLastPayment.textContent = donor.lastPaymentAt
            ? `Last payment: ${formatDateTime(donor.lastPaymentAt)}`
            : 'No recent payments';
        }

        // Plex status card
        const plexStatusEl = document.getElementById('donor-detail-plex-status');
        if (plexStatusEl) {
          const plexParts = [];
          if (donor.hadPreexistingAccess) {
            plexParts.push('<div class="donor-info-card-value access-state access-state--info"><i data-lucide="shield-check" class="access-state-icon"></i> Pre-existing Access</div>');
            plexParts.push('<div class="donor-info-card-label">Access will be preserved on cancellation</div>');
          } else if (donor.plexShareState === 'shared') {
            plexParts.push('<div class="donor-info-card-value access-state access-state--success"><i data-lucide="check-circle" class="access-state-icon"></i> Shared</div>');
            plexParts.push('<div class="donor-info-card-label">Access granted</div>');
          } else if (donor.plexShareState === 'pending') {
            plexParts.push('<div class="donor-info-card-value access-state access-state--warning"><i data-lucide="clock" class="access-state-icon"></i> Pending</div>');
            plexParts.push('<div class="donor-info-card-label">Waiting for acceptance</div>');
          } else if (donor.needsPlexInvite) {
            plexParts.push('<div class="donor-info-card-value access-state access-state--danger"><i data-lucide="mail-x" class="access-state-icon"></i> Not invited</div>');
            plexParts.push(`<div class="donor-info-card-label">Send ${serverName()} invite</div>`);
          } else {
            plexParts.push('<div class="donor-info-card-value">Not checked</div>');
            plexParts.push(`<div class="donor-info-card-label">Refresh ${serverName()} status or configure ${serverName()} settings.</div>`);
          }
          plexStatusEl.innerHTML = plexParts.join('');
        }

        // Contact card
        if (donorDetailEmail) {
          donorDetailEmail.textContent = donor.email || 'No email on file';
        }
        if (donorDetailSubId) {
          donorDetailSubId.textContent = donor.subscriptionId || 'No subscription ID';
        }

        // Payment history visualization
        renderPaymentHistory(donor);

        // Invite details
        if (donorDetailInvite) {
          const invites = Array.isArray(donor.invites) ? donor.invites : [];
          const inviteParts = [];

          if (donor.hadPreexistingAccess) {
            inviteParts.push('<span class="badge badge-note">Pre-existing access - will be preserved</span>');
          } else if (donor.plexShareState === 'shared') {
            inviteParts.push(`<span class="badge badge-visited">${serverName()} shared</span>`);
          } else if (donor.plexShareState === 'pending') {
            inviteParts.push(`<span class="badge badge-note">${serverName()} invite pending</span>`);
          } else if (donor.needsPlexInvite) {
            inviteParts.push(`<span class="badge badge-revoked">Needs ${serverName()} invite</span>`);
          }

          if (invites.length > 0) {
            const invite = invites[0];
            const creator = getInviteCreatorDetails(invite.createdBy);
            inviteParts.push(
              `<span class="badge badge-note" title="${escapeHtml(creator.description)}">${escapeHtml(creator.label)}</span>`
            );
            if (invite.inviteUrl) {
              inviteParts.push(`<a href="${safeHref(invite.inviteUrl)}" target="_blank" rel="noopener">Invite link</a>`);
            }
            if (invite.recipientEmail) {
              inviteParts.push(`<span class="badge badge-note">For ${escapeHtml(invite.recipientEmail)}</span>`);
            }
            if (invite.emailSentAt) {
              const date = new Date(invite.emailSentAt);
              inviteParts.push(`<span class="badge">Emailed ${date.toLocaleDateString()}</span>`);
            }
            if (invite.revokedAt) {
              const date = new Date(invite.revokedAt);
              inviteParts.push(`<span class="badge badge-revoked">Revoked ${date.toLocaleDateString()}</span>`);
            }
          }

          const shareUrl = buildShareUrl(donor.shareLink);
          if (shareUrl) {
            inviteParts.push(`<a href="${safeHref(shareUrl)}" target="_blank" rel="noopener">Setup page</a>`);
            if (donor.shareLink.lastUsedAt) {
              const usedDate = new Date(donor.shareLink.lastUsedAt);
              inviteParts.push(`<span class="badge badge-visited">Visited ${usedDate.toLocaleDateString()}</span>`);
            }
          }

          donorDetailInvite.innerHTML = inviteParts.length > 0 ? inviteParts.join('<br />') : 'No invite or setup link yet.';
        }

        // Error/status notes
        const refreshError = typeof donor.paypalRefreshError === 'string' ? donor.paypalRefreshError.trim() : '';
        if (refreshError && donorDetailError && donorDetailErrorSection) {
          donorDetailError.textContent = refreshError;
          donorDetailErrorSection.hidden = false;
        } else if (donorDetailErrorSection) {
          donorDetailErrorSection.hidden = true;
        }

        renderDonorLibraries(donor);

        // Actions (moved to top in HTML)
        renderDonorActions(donor);

        // Initialize Lucide icons after rendering
        if (typeof lucide !== 'undefined') {
          lucide.createIcons();
        }
      }

      function renderPaymentHistory(donor) {
        const paymentHistory = document.getElementById('payment-history');
        const paymentHistoryBars = document.getElementById('payment-history-bars');
        const paymentHistorySummary = document.getElementById('payment-history-summary');

        if (!paymentHistory || !paymentHistoryBars) return;

        const payments = Array.isArray(donor.payments) ? donor.payments : [];

        if (payments.length === 0) {
          paymentHistory.hidden = true;
          return;
        }

        paymentHistory.hidden = false;

        // Show last 6 payments
        const recentPayments = payments.slice(0, 6).reverse();
        const maxAmount = Math.max(...recentPayments.map(p => p.amount || 0), 1);

        paymentHistoryBars.innerHTML = '';

        recentPayments.forEach(payment => {
          const date = payment.createdAt ? new Date(payment.createdAt) : null;
          const amount = payment.amount || 0;
          const height = (amount / maxAmount) * 100;

          const barEl = document.createElement('div');
          barEl.className = 'payment-bar';
          barEl.title = `${date ? date.toLocaleDateString() : 'Unknown'}: $${amount.toFixed(2)}`;

          const fillEl = document.createElement('div');
          fillEl.className = 'payment-bar-fill';
          fillEl.style.height = `${height}%`;

          const labelEl = document.createElement('div');
          labelEl.className = 'payment-bar-label';
          labelEl.textContent = date ? date.toLocaleDateString('en-US', { month: 'short' }) : 'Unknown';

          const amountEl = document.createElement('div');
          amountEl.className = 'payment-bar-amount';
          amountEl.textContent = `$${amount.toFixed(0)}`;

          barEl.appendChild(fillEl);
          barEl.appendChild(labelEl);
          barEl.appendChild(amountEl);
          paymentHistoryBars.appendChild(barEl);
        });

        if (paymentHistorySummary) {
          const totalPayments = payments.length;
          const totalAmount = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
          paymentHistorySummary.textContent = `${totalPayments} payment${totalPayments !== 1 ? 's' : ''} · $${totalAmount.toFixed(2)} total`;
        }
      }

      function isRevokedStatus(status) {
        return ['trial_expired', 'cancelled', 'expired', 'suspended'].includes(status);
      }

      function getInviteCreatorDetails(createdBy) {
        switch (createdBy) {
          case 'subscriber':
            return {
              label: 'Created by subscriber',
              description: 'This invite was created from the subscriber dashboard.',
            };
          case 'admin':
            return {
              label: 'Created by admin',
              description: 'This invite was created from the admin dashboard.',
            };
          case 'system':
            return {
              label: 'Created automatically',
              description: `${getBrandName()} created this invite as part of an automated access flow.`,
            };
          default:
            return {
              label: 'Creator unknown',
              description: 'This older invite does not include reliable creator information.',
            };
        }
      }

      function canExtendTrialStatus(status) {
        return status === 'trial' || status === 'trial_expired';
      }

      // Subscriptions PayPal still bills: one on record that has not ended.
      function donorHasBillingSubscription(donor) {
        if (!donor || !donor.subscriptionId) return false;
        const status = String(donor.status || '').trim().toLowerCase();
        return !['cancelled', 'canceled', 'expired', 'suspended'].includes(status);
      }

      async function toggleCourtesyAccess(button, donorId) {
        const currentlyEnabled = button.dataset.enabled === 'true';
        const donor = (Array.isArray(state.donors) ? state.donors : []).find(
          (item) => String(item.id) === String(donorId)
        );
        if (currentlyEnabled) {
          const confirmed = await showConfirmModal(
            'Remove courtesy access',
            `This removes courtesy privileges and referral access. Members with paid or trial access keep their ${serverName()} access. Anyone else loses it after 24 hours.`
          );
          if (!confirmed) {
            button.disabled = false;
            return;
          }
        } else if (donorHasBillingSubscription(donor)) {
          const confirmed = await showConfirmModal(
            'Member is still billed through PayPal',
            'Granting courtesy access does not cancel their PayPal subscription, so PayPal keeps billing them. We will email them that their access is now complimentary and that they can cancel PayPal anytime without losing it.',
            { confirmLabel: 'Grant courtesy access', tone: 'primary' }
          );
          if (!confirmed) {
            button.disabled = false;
            return;
          }
        }
        const response = await api(`/api/admin/subscribers/${donorId}/courtesy-access`, {
          method: 'PATCH',
          body: { courtesyAccess: !currentlyEnabled },
        });
        mergeDonorIntoState(response && response.donor);
        const message = (response && response.message) || 'Courtesy access updated.';
        const emailWarning = response && response.emailWarning;
        showDashboardToast(
          emailWarning ? `${message} ${emailWarning}` : message,
          emailWarning ? 'error' : 'success',
          emailWarning ? 7000 : 4000
        );
      }

      function mergeDonorIntoState(updatedDonor) {
        if (!updatedDonor) {
          return false;
        }

        const donors = Array.isArray(state.donors) ? [...state.donors] : [];
        const index = donors.findIndex(
          (item) => String(item.id) === String(updatedDonor.id)
        );
        if (index === -1) {
          donors.push(updatedDonor);
        } else {
          donors[index] = { ...donors[index], ...updatedDonor };
        }
        state.donors = donors;
        return true;
      }

      function renderDonorActions(donor) {
        if (!donorDetailActions) return;

        donorDetailActions.innerHTML = '';
        const actionGroups = {};
        [
          ['access', 'Access & setup', `${serverName()} access and setup links`],
          ['account', 'Account', 'Status and communication'],
          ['danger', 'Remove access', 'Revocation and removal'],
        ].forEach(([key, label, description]) => {
          const group = document.createElement('div');
          group.className = `donor-action-group donor-action-group-${key}`;
          group.setAttribute('role', 'group');
          group.setAttribute('aria-label', label);

          const heading = document.createElement('div');
          heading.className = 'donor-action-group-heading';
          const title = document.createElement('strong');
          title.textContent = label;
          const help = document.createElement('span');
          help.textContent = description;
          heading.append(title, help);

          const buttons = document.createElement('div');
          buttons.className = 'donor-action-group-buttons';
          group.append(heading, buttons);
          donorDetailActions.appendChild(group);
          actionGroups[key] = buttons;
        });

        const appendAction = (groupName, button, iconName, variant = 'secondary') => {
          const label = button.textContent;
          const icon = document.createElement('i');
          icon.setAttribute('data-lucide', iconName);
          icon.setAttribute('aria-hidden', 'true');
          const text = document.createElement('span');
          text.textContent = label;
          button.replaceChildren(icon, text);
          button.dataset.variant = variant;
          actionGroups[groupName].appendChild(button);
        };
        const plexState = state.plex;
        const status = (donor.status || 'pending').toLowerCase();
        const invites = Array.isArray(donor.invites) ? donor.invites : [];
        const activeInvite = invites.find(invite => !invite.revokedAt);
        const shareUrl = buildShareUrl(donor.shareLink);

        // Send Plex invite button
        // Enabled whenever Plex is configured, donor has an email, no active
        // shared access exists, and the subscriber has an active subscription
        // or active trial. A pending invite is informational only; admin can
        // still click to get status feedback.
        const plexConfigured = Boolean(plexState && plexState.configured !== false);
        const statusAllowsInvite =
          status === 'active' || status === 'trial' || Boolean(donor.courtesyAccess);
        const canInvite = plexConfigured && Boolean(donor.email) && !donor.plexShared && statusAllowsInvite;
        const inviteBtn = document.createElement('button');
        inviteBtn.className = 'secondary';
        inviteBtn.textContent = `Send ${serverName()} invite`;
        inviteBtn.disabled = !canInvite;
        inviteBtn.dataset.action = 'invite';
        inviteBtn.dataset.donorId = donor.id;
        if (!plexConfigured) {
          inviteBtn.title = `Configure ${serverName()} settings to send invites.`;
        } else if (!donor.email) {
          inviteBtn.title = `Add an email address to send a ${serverName()} invite.`;
        } else if (donor.plexShared) {
          inviteBtn.title = `User already has ${serverName()} access.`;
        } else if (!statusAllowsInvite) {
          inviteBtn.title = `User must have paid, trial, or courtesy access to receive a ${serverName()} invite.`;
        } else if (donor.plexPending) {
          inviteBtn.title = `A ${serverName()} invite is already pending; click to check status or resend.`;
        } else {
          inviteBtn.title = `Send a ${serverName()} invite to this subscriber.`;
        }
        appendAction('access', inviteBtn, 'send', canInvite ? 'primary' : 'secondary');

        // Copy setup link
        const shareBtn = document.createElement('button');
        shareBtn.className = 'secondary';
        shareBtn.textContent = 'Copy setup link';
        shareBtn.disabled = !shareUrl;
        shareBtn.dataset.action = 'share';
        shareBtn.dataset.donorId = donor.id;
        shareBtn.title = shareUrl ? 'Copy the existing setup link' : 'Create a setup link first';
        appendAction(
          'access',
          shareBtn,
          'copy',
          !canInvite && shareUrl ? 'primary' : 'secondary'
        );

        const courtesyBtn = document.createElement('button');
        courtesyBtn.className = 'secondary';
        courtesyBtn.textContent = donor.courtesyAccess
          ? 'Remove courtesy access'
          : 'Grant courtesy access';
        courtesyBtn.dataset.action = 'courtesy-access';
        courtesyBtn.dataset.donorId = donor.id;
        courtesyBtn.dataset.enabled = donor.courtesyAccess ? 'true' : 'false';
        courtesyBtn.title = donor.courtesyAccess
          ? `Remove ${getBrandName()} courtesy privileges. Members without paid access lose ${serverName()} access after 24 hours`
          : 'Grant admin-managed courtesy access and referral privileges';
        appendAction(
          'account',
          courtesyBtn,
          donor.courtesyAccess ? 'user-minus' : 'user-plus'
        );

        // Verify payment
        const refreshBtn = document.createElement('button');
        refreshBtn.className = 'secondary';
        refreshBtn.textContent = 'Refresh PayPal status';
        refreshBtn.dataset.action = 'refresh';
        refreshBtn.dataset.donorId = donor.id;
        refreshBtn.title = 'Refresh this subscriber from PayPal';
        appendAction('account', refreshBtn, 'refresh-cw');

        const extendTrialBtn = document.createElement('button');
        extendTrialBtn.className = 'secondary';
        extendTrialBtn.textContent = 'Extend trial';
        extendTrialBtn.disabled = !canExtendTrialStatus(status);
        extendTrialBtn.dataset.action = 'extend-trial';
        extendTrialBtn.dataset.donorId = donor.id;
        extendTrialBtn.title = canExtendTrialStatus(status)
          ? 'Extend this trial by 1-30 days'
          : 'Only trial subscribers can have their trial extended';
        appendAction('account', extendTrialBtn, 'calendar-plus');

        // Generate new invite link
        const shareGenBtn = document.createElement('button');
        shareGenBtn.className = 'secondary';
        shareGenBtn.textContent = 'Create new setup link';
        shareGenBtn.dataset.action = 'share-generate';
        shareGenBtn.dataset.donorId = donor.id;
        shareGenBtn.title = 'Create a new setup link for account setup or recovery';
        appendAction(
          'access',
          shareGenBtn,
          'link',
          !canInvite && !shareUrl ? 'primary' : 'secondary'
        );

        const canSendSetupEmail = Boolean(
          shareUrl &&
            donor.email &&
            donor.courtesyAccess &&
            donor.hadPreexistingAccess
        );
        const setupEmailBtn = document.createElement('button');
        setupEmailBtn.className = 'secondary';
        setupEmailBtn.textContent = 'Send setup email';
        setupEmailBtn.disabled = !canSendSetupEmail;
        setupEmailBtn.dataset.action = 'setup-email';
        setupEmailBtn.dataset.donorId = donor.id;
        setupEmailBtn.title = canSendSetupEmail
          ? 'Email this imported courtesy member their current setup link'
          : !donor.hadPreexistingAccess
          ? 'Setup emails use the imported courtesy member template'
          : !shareUrl
          ? 'Create a setup link first'
          : 'An email address and courtesy access are required';
        appendAction('access', setupEmailBtn, 'mail');

        // Resend email
        const canResend = Boolean(activeInvite && activeInvite.inviteUrl);
        const resendBtn = document.createElement('button');
        resendBtn.className = 'secondary';
        resendBtn.textContent = 'Resend email';
        resendBtn.disabled = !canResend;
        resendBtn.dataset.action = 'resend';
        resendBtn.dataset.donorId = donor.id;
        resendBtn.title = canResend ? 'Resend the most recent invite email' : 'No active invite available to resend';
        appendAction('account', resendBtn, 'mail');

        // Revoke Plex invite
        const canRevoke = Boolean(activeInvite);
        const revokeBtn = document.createElement('button');
        revokeBtn.className = 'danger secondary';
        revokeBtn.textContent = `Revoke ${serverName()} invite`;
        revokeBtn.disabled = !canRevoke;
        revokeBtn.dataset.action = 'revoke';
        revokeBtn.dataset.donorId = donor.id;
        if (activeInvite) {
          const creator = getInviteCreatorDetails(activeInvite.createdBy);
          revokeBtn.dataset.inviteCreator = activeInvite.createdBy || 'unknown';
          revokeBtn.title = `Revoke the most recent active invite. ${creator.description}`;
        } else {
          revokeBtn.title = 'No active invite available to revoke';
        }
        appendAction('danger', revokeBtn, 'mail-x', 'danger');

        const canRevokePlex = Boolean(
          plexState &&
            plexState.configured !== false &&
            (donor.plexShared || donor.plexPending) &&
            !isRevokedStatus(status)
        );
        const revokePlexBtn = document.createElement('button');
        revokePlexBtn.className = 'danger secondary';
        revokePlexBtn.textContent = `Revoke ${serverName()} access`;
        revokePlexBtn.disabled = !canRevokePlex;
        revokePlexBtn.dataset.action = 'revoke-plex';
        revokePlexBtn.dataset.donorId = donor.id;
        revokePlexBtn.title = canRevokePlex
          ? `Revoke ${serverName()} access for this subscriber`
          : isRevokedStatus(status)
          ? `${serverName()} access is already revoked or expired for this subscriber`
          : `Revoke is available only for subscribers with ${serverName()} access or a pending share`;
        appendAction('danger', revokePlexBtn, 'shield-x', 'danger');

        // Remove subscriber
        const removeBtn = document.createElement('button');
        removeBtn.className = 'danger secondary';
        removeBtn.textContent = 'Remove subscriber';
        removeBtn.dataset.action = 'remove';
        removeBtn.dataset.donorId = donor.id;
        removeBtn.title =
          `Remove this subscriber and local records without changing ${serverName()} access`;
        appendAction('danger', removeBtn, 'trash-2', 'danger');

        // Disabled buttons do not reliably show their title tooltip, so say
        // why each unavailable action is off right under its group.
        ['access', 'account'].forEach((groupName) => {
          const buttons = actionGroups[groupName];
          if (!buttons) return;
          const unavailable = Array.from(buttons.querySelectorAll('button:disabled')).filter(
            (button) => button.title
          );
          if (!unavailable.length) return;
          const notes = document.createElement('ul');
          notes.className = 'donor-action-notes';
          unavailable.forEach((button, index) => {
            const note = document.createElement('li');
            note.id = `donor-action-note-${groupName}-${index}`;
            const label = document.createElement('strong');
            label.textContent = `${button.textContent.trim()}: `;
            note.append(label, document.createTextNode(button.title));
            notes.appendChild(note);
            button.setAttribute('aria-describedby', note.id);
          });
          buttons.parentElement.appendChild(notes);
        });
      }

      function showDonorsEmptyState() {
        closeDonorDetailModal({ preserveSelection: true });
        selectedDonorId = null;
        if (donorsEmptyState) {
          donorsEmptyState.hidden = false;
        }
      }

      function renderSubscribers() {
        closeSubscriberActionMenu();

        // Use new master-detail layout if elements exist
        if (donorsList) {
          if (plexStatusNote) {
            plexStatusNote.textContent = '';
            plexStatusNote.hidden = true;
            delete plexStatusNote.dataset.state;
            const plexState = state.plex;
            if (plexState) {
              if (!plexState.configured) {
                plexStatusNote.textContent = `Configure ${serverName()} settings to send invites from this dashboard.`;
                plexStatusNote.dataset.state = 'warning';
                const openSettings = document.createElement('button');
                openSettings.type = 'button';
                openSettings.className = 'secondary';
                openSettings.textContent = 'Open Integrations';
                openSettings.addEventListener('click', () => {
                  setActiveDashboardView('integration');
                  scrollToIntegrationSection(
                    document.getElementById(`integration-${getActiveMediaServer(state.settings || {}).id}`)
                  );
                });
                plexStatusNote.appendChild(openSettings);
                plexStatusNote.hidden = false;
              } else if (plexState.error) {
                plexStatusNote.textContent = `Unable to refresh ${serverName()} members: ${plexState.error}`;
                plexStatusNote.dataset.state = 'error';
                plexStatusNote.hidden = false;
              }
            }
          }

          renderAdminMetrics();
          updateFilterCounts();
          renderDonorsList();

          // Re-render selected donor if exists
          if (selectedDonorId) {
            const donors = Array.isArray(state.donors) ? state.donors : [];
            const donor = donors.find(d => String(d.id) === String(selectedDonorId));
            if (donor) {
              renderDonorDetail(donor);
            } else {
              showDonorsEmptyState();
              selectedDonorId = null;
            }
          } else {
            showDonorsEmptyState();
          }
          return;
        }

        // Fallback to old table rendering if master-detail elements don't exist
        if (!subscribersTable) {
          return;
        }
        if (plexStatusNote) {
          plexStatusNote.textContent = '';
          plexStatusNote.hidden = true;
          delete plexStatusNote.dataset.state;
          const plexState = state.plex;
          if (plexState) {
            if (!plexState.configured) {
              plexStatusNote.textContent =
                `Configure ${serverName()} settings to send invites from this dashboard.`;
              plexStatusNote.hidden = false;
            } else if (plexState.error) {
              plexStatusNote.textContent = `Unable to refresh ${serverName()} members: ${plexState.error}`;
              plexStatusNote.dataset.state = 'error';
              plexStatusNote.hidden = false;
            }
          }
        }

        const donors = Array.isArray(state.donors) ? state.donors : [];
        subscribersTable.innerHTML = '';
        if (donors.length === 0) {
          const row = document.createElement('tr');
          const cell = document.createElement('td');
          cell.colSpan = 5;
          cell.textContent = 'No subscribers yet.';
          cell.style.color = 'var(--text-muted-soft)';
          row.appendChild(cell);
          subscribersTable.appendChild(row);
          return;
        }

        const template = document.getElementById('subscriber-row');
        const plexState = state.plex;
        donors.forEach((donor) => {
          const clone = template.content.cloneNode(true);
          const row = clone.querySelector('.setup-link-row');
          row.dataset.id = donor.id;
          const subscriberCell = clone.querySelector('.col-subscriber');
          const statusPill = clone.querySelector('.status-pill');
          const statusNote = clone.querySelector('.status-note');
          const lastPaymentCell = clone.querySelector('.col-last-payment');
          const inviteCell = clone.querySelector('.col-invite');
          const actionMenu = clone.querySelector('.action-menu');
          const actionMenuToggle = clone.querySelector('[data-menu-toggle]');
          const actionMenuPanel = clone.querySelector('.action-menu-panel');

          if (actionMenu) {
            actionMenu.classList.remove('open');
          }

          if (actionMenuToggle && actionMenuPanel) {
            const baseId = row.dataset.id
              ? `donor-${row.dataset.id}`
              : donor.subscriptionId
              ? `subscription-${donor.subscriptionId}`
              : `donor-${Math.random().toString(36).slice(2)}`;
            const sanitizedId = String(baseId).replace(/[^a-zA-Z0-9_-]/g, '-');
            const toggleId = `subscriber-actions-toggle-${sanitizedId}`;
            const panelId = `subscriber-actions-panel-${sanitizedId}`;
            actionMenuToggle.id = toggleId;
            actionMenuToggle.setAttribute('aria-controls', panelId);
            actionMenuToggle.setAttribute('aria-haspopup', 'menu');
            actionMenuToggle.setAttribute('aria-expanded', 'false');
            actionMenuPanel.id = panelId;
            actionMenuPanel.setAttribute('aria-labelledby', toggleId);
            actionMenuPanel.setAttribute('aria-hidden', 'true');
            actionMenuPanel.hidden = true;
          }

          subscriberCell.innerHTML = `<strong>${escapeHtml(donor.name || donor.email || 'Unknown')}</strong><br /><span class="subscriber-cell-meta">${escapeHtml(donor.email || 'No email')}<br/>Sub ID: ${escapeHtml(donor.subscriptionId || 'No subscription ID')}</span>`;

          const status = (donor.status || 'pending').toLowerCase();
          renderDonorStatusPill(statusPill, donor);

          if (statusNote) {
            const refreshError =
              typeof donor.paypalRefreshError === 'string'
                ? donor.paypalRefreshError.trim()
                : '';
            if (refreshError) {
              statusNote.textContent = refreshError;
              statusNote.hidden = false;
            } else {
              statusNote.textContent = '';
              statusNote.hidden = true;
            }
          }

          const paymentText = formatAmount(donor);
          if (donor.lastPaymentAt) {
            const dateText = formatDateTime(donor.lastPaymentAt);
            if (paymentText) {
              lastPaymentCell.textContent = '';
              lastPaymentCell.append(document.createTextNode(dateText));
              lastPaymentCell.append(document.createElement('br'));
              const badge = document.createElement('span');
              badge.className = 'badge';
              badge.textContent = paymentText;
              lastPaymentCell.append(badge);
            } else {
              lastPaymentCell.textContent = dateText;
            }
          } else if (paymentText) {
            lastPaymentCell.innerHTML = `<span class="badge">${escapeHtml(paymentText)}</span>`;
          } else {
            lastPaymentCell.textContent = 'No payment';
          }

          const invites = Array.isArray(donor.invites) ? donor.invites : [];
          const inviteParts = [];
          if (donor.plexShareState === 'shared') {
            inviteParts.push(
              `<span class="badge badge-visited" title="This subscriber already has ${serverName()} access.">${serverName()} shared</span>`
            );
          } else if (donor.plexShareState === 'pending') {
            inviteParts.push(
              `<span class="badge badge-note" title="A ${serverName()} invite is pending acceptance.">${serverName()} invite pending</span>`
            );
          } else if (donor.needsPlexInvite) {
            inviteParts.push(
              `<span class="badge badge-revoked" title="Send a ${serverName()} invite to grant access.">Needs ${serverName()} invite</span>`
            );
          }
          if (invites.length > 0) {
            const invite = invites[0];
            if (invite.inviteUrl) {
              inviteParts.push(`<a href="${safeHref(invite.inviteUrl)}" target="_blank" rel="noopener">Invite link</a>`);
            }
            if (invite.recipientEmail) {
              inviteParts.push(
                `<span class="badge badge-note">For ${escapeHtml(
                  invite.recipientEmail
                )}</span>`
              );
            }
            if (invite.emailSentAt) {
              const date = new Date(invite.emailSentAt);
              inviteParts.push(`<span class="badge">Emailed ${date.toLocaleDateString()}</span>`);
            }
            if (invite.revokedAt) {
              const date = new Date(invite.revokedAt);
              inviteParts.push(`<span class="badge badge-revoked">Revoked ${date.toLocaleDateString()}</span>`);
            }
          }

          const shareUrl = buildShareUrl(donor.shareLink);
          if (shareUrl) {
            inviteParts.push(
              `<a href="${safeHref(shareUrl)}" target="_blank" rel="noopener">Setup page</a>`
            );
            if (donor.shareLink.lastUsedAt) {
              const usedDate = new Date(donor.shareLink.lastUsedAt);
              inviteParts.push(
                `<span class="badge badge-visited">Visited ${usedDate.toLocaleDateString()}</span>`
              );
            }
          }

          const activeInvite = invites.find((invite) => !invite.revokedAt);
          const inviteButton = clone.querySelector('button[data-action="invite"]');
          const shareButton = clone.querySelector('button[data-action="share"]');
          const shareGenerateButton = clone.querySelector(
            'button[data-action="share-generate"]'
          );
          const setupEmailButton = clone.querySelector(
            'button[data-action="setup-email"]'
          );
          const extendTrialButton = clone.querySelector(
            'button[data-action="extend-trial"]'
          );
          const resendButton = clone.querySelector('button[data-action="resend"]');
          const revokeButton = clone.querySelector('button[data-action="revoke"]');
          const revokePlexButton = clone.querySelector(
            'button[data-action="revoke-plex"]'
          );
          const removeButton = clone.querySelector('button[data-action="remove"]');

          const hasShareUrl = Boolean(shareUrl);

          if (inviteButton) {
            const canInvite = Boolean(donor.needsPlexInvite);
            inviteButton.disabled = !canInvite;
            let inviteTitle = '';
            if (!plexState || plexState.configured === false) {
              inviteTitle = `Configure ${serverName()} settings to send invites.`;
            } else if (!donor.email) {
              inviteTitle = `Add an email address to send a ${serverName()} invite.`;
            } else if (donor.plexShared) {
              inviteTitle = `User already has ${serverName()} access.`;
            } else if (donor.plexPending) {
              inviteTitle = `A ${serverName()} invite has already been sent and is pending acceptance.`;
            } else if (status === 'pending') {
              inviteTitle =
                `Pending subscribers must activate their subscription before a ${serverName()} invite can be sent.`;
            } else if (canInvite) {
              inviteTitle = `Send a ${serverName()} invite to this subscriber.`;
            } else {
              inviteTitle = `${serverName()} invite is not available for this subscriber right now.`;
            }
            inviteButton.title = inviteTitle;
          }

          if (shareButton) {
            shareButton.disabled = !hasShareUrl;
            shareButton.title = hasShareUrl
              ? 'Copy the existing setup link'
              : 'Create a setup link first';
          }

          if (shareGenerateButton) {
            shareGenerateButton.title = 'Create a new setup link for account setup or recovery';
          }

          if (setupEmailButton) {
            const canSendSetupEmail = Boolean(
              hasShareUrl &&
                donor.email &&
                donor.courtesyAccess &&
                donor.hadPreexistingAccess
            );
            setupEmailButton.disabled = !canSendSetupEmail;
            setupEmailButton.title = canSendSetupEmail
              ? 'Email this imported courtesy member their current setup link'
              : !donor.hadPreexistingAccess
              ? 'Setup emails use the imported courtesy member template'
              : !hasShareUrl
              ? 'Create a setup link first'
              : 'An email address and courtesy access are required';
          }

          if (extendTrialButton) {
            const canExtend = canExtendTrialStatus(status);
            extendTrialButton.disabled = !canExtend;
            extendTrialButton.title = canExtend
              ? 'Extend this trial by 1-30 days'
              : 'Only trial subscribers can have their trial extended';
          }

          if (resendButton) {
            const canResend = Boolean(activeInvite && activeInvite.inviteUrl);
            resendButton.disabled = !canResend;
            resendButton.title = canResend
              ? 'Resend the most recent invite email'
              : 'No active invite available to resend';
          }

          if (revokeButton) {
            const canRevoke = Boolean(activeInvite);
            revokeButton.disabled = !canRevoke;
            revokeButton.title = canRevoke
              ? 'Revoke the most recent active invite'
              : 'No active invite available to revoke';
          }

          if (revokePlexButton) {
            const canRevokePlex = Boolean(
              plexState &&
                plexState.configured !== false &&
                (donor.plexShared || donor.plexPending) &&
                !isRevokedStatus(status)
            );
            revokePlexButton.disabled = !canRevokePlex;
            revokePlexButton.title = canRevokePlex
              ? `Revoke ${serverName()} access for this subscriber`
              : isRevokedStatus(status)
              ? `${serverName()} access is already revoked or expired for this subscriber`
              : `Revoke is available only for subscribers with ${serverName()} access or a pending share`;
          }

          if (removeButton) {
            removeButton.title =
              `Remove this subscriber and local records without changing ${serverName()} access`;
          }

          if (inviteParts.length > 0) {
            inviteCell.innerHTML = inviteParts.join('<br />');
          } else {
            inviteCell.textContent = 'No invite or setup link';
          }

          subscribersTable.appendChild(clone);
        });
      }

      function formatAmount(donor) {
        const payment = donor.payments && donor.payments[0];
        if (payment && payment.amount) {
          return `${payment.amount} ${payment.currency || ''}`.trim();
        }
        if (donor.lastPaymentAt) {
          return '';
        }
        return 'No payment recorded';
      }

      function parseEventPayload(payload) {
        if (!payload) {
          return {};
        }
        if (typeof payload === 'object') {
          return payload;
        }
        try {
          const parsed = JSON.parse(payload);
          return parsed && typeof parsed === 'object' ? parsed : { value: parsed };
        } catch (e) {
          return { message: String(payload) };
        }
      }

      function humanizeEventType(eventType) {
        const knownEvents = {
          'paypal.webhook.received': 'PayPal webhook received',
          'paypal.subscription.activated': 'Subscription activated',
          'paypal.subscription.cancelled': 'Subscription cancelled',
          'paypal.subscription.canceled': 'Subscription cancelled',
          'paypal.subscription.suspended': 'Subscription suspended',
          'paypal.subscription.expired': 'Subscription expired',
          'paypal.payment.completed': 'Payment completed',
          'paypal.payment.failed': 'Payment failed',
          'invite.auto.generated': 'Setup link created automatically',
          'invite.auto.skipped': 'Automatic invite skipped',
          'invite.auto.failed': 'Automatic invite failed',
          'invite.trial.generated': 'Trial setup link created',
          'plex.invite.admin_sent': `${serverName()} invite sent by admin`,
          'plex.invite.revoked': `${serverName()} invite revoked`,
          'plex.access.revoked': `${serverName()} access revoked`,
          'announcement.email.sent': 'Announcement email sent',
          'automation.ups.event.accepted': 'UPS event received',
          'automation.ups.test.email.sent': 'UPS test email sent',
        };
        if (knownEvents[eventType]) {
          return knownEvents[eventType];
        }
        return String(eventType || 'Unknown event')
          .replace(/[._-]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .replace(/\b\w/g, (letter) => letter.toUpperCase());
      }

      function getEventTone(eventType, payload) {
        const combined = `${eventType || ''} ${payload.status || ''} ${payload.reason || ''}`.toLowerCase();
        if (/(failed|failure|error|revoked|cancelled|canceled|expired|suspended|shutdown)/.test(combined)) {
          return 'danger';
        }
        if (/(skipped|pending|warning|test|received)/.test(combined)) {
          return 'warning';
        }
        if (/(completed|activated|generated|sent|accepted|created|success)/.test(combined)) {
          return 'success';
        }
        return 'info';
      }

      function getEventIcon(tone, eventType) {
        const type = String(eventType || '').toLowerCase();
        if (type.includes('paypal') || type.includes('payment') || type.includes('subscription')) {
          return '$';
        }
        if (type.includes('plex') || type.includes('invite')) {
          return 'P';
        }
        if (type.includes('announcement') || type.includes('email')) {
          return '@';
        }
        if (type.includes('ups') || type.includes('automation')) {
          return '!';
        }
        return tone === 'danger' ? '!' : tone === 'warning' ? 'i' : 'OK';
      }

      function getEventPrimaryTarget(payload) {
        return (
          payload.donorDisplayName ||
          payload.donorName ||
          payload.name ||
          payload.donorEmail ||
          payload.email ||
          payload.recipient ||
          payload.plexEmail ||
          payload.subscriptionId ||
          payload.paypalSubscriptionId ||
          payload.eventType ||
          ''
        );
      }

      function describeEvent(eventType, payload) {
        const target = getEventPrimaryTarget(payload);
        const status = payload.status || payload.subscriptionStatus || payload.paymentStatus || '';
        const reason = payload.reason || payload.error || payload.message || '';
        const sentCount = payload.sentCount ?? payload.sent ?? payload.recipientCount;

        if (eventType === 'paypal.webhook.received') {
          return payload.eventType
            ? `PayPal delivered ${payload.eventType}.`
            : 'PayPal delivered a webhook event for processing.';
        }
        if (eventType === 'announcement.email.sent') {
          return typeof sentCount !== 'undefined'
            ? `Announcement delivered to ${sentCount} subscriber${Number(sentCount) === 1 ? '' : 's'}.`
            : 'Announcement email was sent to subscribers.';
        }
        if (eventType && eventType.startsWith('invite.auto.')) {
          if (eventType.endsWith('.skipped') && reason) {
            return `No invite was sent because ${String(reason).replace(/_/g, ' ')}.`;
          }
          if (eventType.endsWith('.failed') && reason) {
            return `Invite automation could not finish: ${reason}.`;
          }
          return target
            ? `A setup link was prepared for ${target}.`
            : 'A setup link was prepared automatically.';
        }
        if (eventType && eventType.includes('plex')) {
          return target
            ? `${serverName()} access workflow updated for ${target}.`
            : `${serverName()} access workflow was updated.`;
        }
        if (eventType && eventType.includes('subscription')) {
          return target
            ? `Subscription status updated for ${target}${status ? ` to ${status}` : ''}.`
            : `Subscription status changed${status ? ` to ${status}` : ''}.`;
        }
        if (eventType && eventType.includes('payment')) {
          const amount = payload.amount ? `${payload.amount} ${payload.currency || ''}`.trim() : '';
          return target
            ? `Payment ${status || 'event'} recorded for ${target}${amount ? ` (${amount})` : ''}.`
            : `Payment ${status || 'event'} recorded${amount ? ` (${amount})` : ''}.`;
        }
        if (reason) {
          return String(reason).replace(/_/g, ' ');
        }
        return target
          ? `Related record: ${target}.`
          : `Event captured by ${getBrandName()}.`;
      }

      function getEventChips(eventType, payload) {
        const chips = [];
        const addChip = (label, value) => {
          if (value === null || typeof value === 'undefined' || value === '') {
            return;
          }
          chips.push(`${label}: ${String(value).replace(/_/g, ' ')}`);
        };

        addChip('Source', eventType && eventType.split('.')[0]);
        addChip('Status', payload.status || payload.subscriptionStatus || payload.paymentStatus);
        addChip(
          'Subscriber',
          payload.donorDisplayName ||
            payload.donorName ||
            payload.donorEmail ||
            payload.email
        );
        addChip('Subscription', payload.subscriptionId || payload.paypalSubscriptionId);
        addChip('Reason', payload.reason);
        return chips.slice(0, 4);
      }

      function renderEvents() {
        eventsList.innerHTML = '';
        const source = Array.isArray(state.events) ? state.events : [];
        const filtered = source.filter(event => {
          const payload = parseEventPayload(event.payload);
          return (activityTone === 'all' || getEventTone(event.eventType, payload) === activityTone) &&
            (!activityQuery || `${event.eventType} ${describeEvent(event.eventType, payload)} ${JSON.stringify(payload)}`.toLowerCase().includes(activityQuery));
        });
        const eventsToShow = filtered.slice(0, activityLimit);
        document.getElementById('activity-summary').textContent = `${eventsToShow.length} of ${filtered.length} matching events`;
        document.getElementById('activity-show-more').hidden = filtered.length <= activityLimit;
        if (eventsToShow.length === 0) {
          const li = document.createElement('li');
          li.style.border = 'none';
          li.innerHTML = source.length ? '<div class="empty-state"><strong>No matching activity</strong><span>Change the search or reset the filters to see recent events.</span></div>' : `<div class="empty-state">
            <div class="empty-state-icon"><svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/></svg></div>
            <span class="empty-state-title">No activity yet</span>
            <span class="empty-state-description">Webhook events and admin actions will appear here as they happen.</span>
          </div>`;
          eventsList.appendChild(li);
          return;
        }
        eventsToShow.forEach((event) => {
          const li = document.createElement('li');
          const parsedPayload = parseEventPayload(event.payload);
          const payload = JSON.stringify(parsedPayload, null, 2);
          const timestamp = escapeHtml(formatDateTime(event.createdAt));
          const eventTypeRaw = event && event.eventType ? event.eventType : 'Unknown event';
          const title = escapeHtml(humanizeEventType(eventTypeRaw));
          const description = escapeHtml(describeEvent(eventTypeRaw, parsedPayload));
          const tone = getEventTone(eventTypeRaw, parsedPayload);
          const chips = getEventChips(eventTypeRaw, parsedPayload)
            .map((chip) => `<span class="event-chip">${escapeHtml(chip)}</span>`)
            .join('');
          const safePayload = escapeHtml(payload || '');
          li.dataset.tone = tone;
          li.dataset.eventIcon = getEventIcon(tone, eventTypeRaw);
          li.innerHTML = `
            <div class="event-card-header">
              <div>
                <strong class="event-title">${title}</strong>
                <p class="event-description">${description}</p>
              </div>
              <time>${timestamp}</time>
            </div>
            ${chips ? `<div class="event-meta-row">${chips}</div>` : ''}
            <details class="event-payload-details">
              <summary>Technical details</summary>
              <pre class="event-payload">${safePayload}</pre>
            </details>
          `;
          eventsList.appendChild(li);
        });
    }

    async function refreshShareLinks() {
      if (!state.authenticated) {
        state.shareLinks = [];
        return;
      }
      try {
        const response = await api('/api/admin/share-links');
        state.shareLinks = response.shareLinks || [];
      } catch (err) {
        console.error(err);
        state.shareLinks = [];
      }
    }

      function renderAdminAccountPanel() {
        if (!adminAccountPanel) {
          return;
        }
      if (!state.authenticated) {
        adminAccountPanel.classList.add('hidden');
        if (adminCredentialsForm) {
          adminCredentialsForm.reset();
        }
        if (adminAccountDescription) {
          adminAccountDescription.textContent =
            'Update the username and password used to access this dashboard. Password changes require at least 12 characters.';
        }
        if (adminTwoFactorDescription) {
          adminTwoFactorDescription.textContent =
            'Add a QR-based authenticator app check for admin sign-in.';
        }
        resetPendingTwoFactorSetup();
        return;
      }

      adminAccountPanel.classList.remove('hidden');

      if (adminAccountDescription) {
        adminAccountDescription.textContent =
          'Update the username and password used to access this dashboard. Password changes require at least 12 characters.';
      }

      const twoFactorEnabled = Boolean(
        state.adminTwoFactor && state.adminTwoFactor.enabled
      );
      if (adminTwoFactorDescription) {
        adminTwoFactorDescription.textContent = twoFactorEnabled
          ? 'Authenticator app 2FA is enabled for admin sign-in.'
          : 'Authenticator app 2FA is currently off. Scan a QR code to enable it.';
      }
      if (adminTwoFactorStartButton) {
        adminTwoFactorStartButton.textContent = twoFactorEnabled
          ? 'Generate new QR code'
          : 'Set up 2FA';
      }
      if (adminTwoFactorDisableButton) {
        adminTwoFactorDisableButton.disabled = !twoFactorEnabled;
        adminTwoFactorDisableButton.hidden = !twoFactorEnabled;
      }
      if (adminTwoFactorForm && !state.pendingTwoFactorSetup) {
        setFormStatus(adminTwoFactorForm, '');
      }

      if (adminCredentialsForm) {
        const usernameInput = adminCredentialsForm.querySelector("input[name='username']");
        if (usernameInput && document.activeElement !== usernameInput) {
          usernameInput.value = state.adminUsername || '';
        }

        adminCredentialsForm.querySelectorAll('input').forEach((input) => {
          input.disabled = false;
        });
      }

      if (adminTwoFactorSetupPanel && state.pendingTwoFactorSetup) {
        adminTwoFactorSetupPanel.classList.remove('hidden');
      } else if (adminTwoFactorSetupPanel) {
        adminTwoFactorSetupPanel.classList.add('hidden');
      }
      if (adminTwoFactorQr && state.pendingTwoFactorSetup && state.pendingTwoFactorSetup.qrCodeDataUrl) {
        adminTwoFactorQr.src = state.pendingTwoFactorSetup.qrCodeDataUrl;
      }
      if (adminTwoFactorManualKey) {
        adminTwoFactorManualKey.value =
          state.pendingTwoFactorSetup && state.pendingTwoFactorSetup.manualEntryKey
            ? state.pendingTwoFactorSetup.manualEntryKey
            : '';
      }
      if (adminTwoFactorVerifyButton) {
        adminTwoFactorVerifyButton.disabled = !state.pendingTwoFactorSetup;
          adminTwoFactorVerifyButton.hidden = adminTwoFactorVerifyButton.disabled;
      }
    }

    async function loadAdminAccount() {
      if (!state.authenticated) {
        return;
      }
      try {
        const response = await api('/api/admin/account');
        if (response && response.username) {
          state.adminUsername = response.username;
        }
        applyTwoFactorState(response && response.twoFactor ? response.twoFactor : null);
        applyAdminOnboardingState(response && response.onboarding ? response.onboarding : null);
      } catch (err) {
        console.error('Failed to load admin account details', err);
      }
    }

    async function loadDashboardData() {
      if (dashboardDataPromise) {
        return dashboardDataPromise;
      }

      dashboardDataPromise = (async () => {
        try {
          if (!state.authenticated) {
            return;
          }
          try {
            const query = state.support.includeResolved ? '?includeResolved=1' : '';
            const response = await api(`/api/admin/dashboard${query}`);
            if (response.adminUsername) {
              state.adminUsername = response.adminUsername;
            }
            applyTwoFactorState(response && response.twoFactor ? response.twoFactor : null);
            applyAdminOnboardingState(response && response.onboarding ? response.onboarding : null);
            const previousErrors = new Map(
              (Array.isArray(state.donors) ? state.donors : []).map((existing) => [
                String(existing.id),
                typeof existing.paypalRefreshError === 'string'
                  ? existing.paypalRefreshError
                  : '',
              ])
            );
            const donorsFromApi = Array.isArray(response.donors)
              ? response.donors.map((donor) => {
                  const normalizedError =
                    typeof donor.paypalRefreshError === 'string'
                      ? donor.paypalRefreshError
                      : '';
                  const normalizedStatus = (donor.status || '').toLowerCase();
                  const fallbackError = previousErrors.get(String(donor.id)) || '';
                  const effectiveError = normalizedError
                    ? normalizedError
                    : normalizedStatus === 'active'
                    ? ''
                    : fallbackError;
                  return {
                    ...donor,
                    paypalRefreshError: effectiveError,
                  };
                })
              : [];
            state.donors = donorsFromApi;
            state.plex = response.plex || null;
            state.events = response.events || [];
            dashboardLoadError = '';
            applySettingsPayload(response.settings || {});
            applyPaypalPlanPayload(response.paypalPlan || null);
            state.shareLinks = response.shareLinks || [];
            const support = response.support || {};
            const threads = Array.isArray(support.threads) ? support.threads : [];
            state.support.threads = threads;
            if (
              !threads.some(
                (thread) =>
                  thread.request && thread.request.id === state.support.activeThreadId
              )
            ) {
              state.support.activeThreadId =
                threads.length > 0 ? threads[0].request.id : null;
            }
            state.support.error = '';
            state.support.loaded = true;
          } catch (err) {
            console.error('Failed to load dashboard data', err);
            dashboardLoadError = `${err.message || 'Check your connection and try again.'} Previously loaded data, if available, is still shown.`;
            if (err && err.status === 429) {
              showDashboardToast(
                err.message || 'Too many requests. Please wait before trying again.',
                'error',
                6000
              );
              return;
            }
          }
        } finally {
          try {
            render();
          } finally {
            dashboardDataPromise = null;
          }
        }
      })();

      return dashboardDataPromise;
    }

    async function handleManualRefresh() {
      if (refreshButton) {
        refreshButton.disabled = true;
      }
      try {
        let syncResponse = null;
        let plexSyncFailed = false;

        // Sync Plex status first when available, but always do a full dashboard reload after.
        if (state.plex && state.plex.configured) {
          try {
            syncResponse = await api('/api/admin/plex/sync-status-now', {
              method: 'POST',
            });
          } catch (plexErr) {
            console.warn(`Failed to sync ${serverName()} status during refresh:`, plexErr);
            plexSyncFailed = true;
          }
        }

        await loadDashboardData();
        if (dashboardLoadError) return;

        const detailLines = ['Subscriber list refreshed with the latest dashboard data.'];

        if (syncResponse) {
          if (typeof syncResponse.message === 'string' && syncResponse.message.trim()) {
            detailLines.push(syncResponse.message.trim());
          }
          if (Number.isFinite(syncResponse.accessEligibleDonorsChecked)) {
            detailLines.push(
              `${syncResponse.accessEligibleDonorsChecked} active or trial subscribers checked against current ${serverName()} shares.`
            );
          }
          if (
            Number.isFinite(syncResponse.ignoredLinkedCount) &&
            syncResponse.ignoredLinkedCount > 0
          ) {
            detailLines.push(
              `${syncResponse.ignoredLinkedCount} inactive subscribers still have ${serverName()} identity data on file and were not counted as current access issues.`
            );
          }
          if (
            Array.isArray(syncResponse.mismatchedDonors) &&
            syncResponse.mismatchedDonors.length > 0
          ) {
            const donorLabels = syncResponse.mismatchedDonors
              .slice(0, 5)
              .map(
                (donor) =>
                  donor.name || donor.email || `Subscriber #${donor.id}`
              );
            detailLines.push(`Needs attention: ${donorLabels.join(', ')}.`);
          }
        } else if (plexSyncFailed) {
          detailLines.push(`${serverName()} sync did not complete, but the dashboard data was still reloaded.`);
        }

        await showNoticeModal('Subscriber List Refreshed', 'The subscriber list has been updated.', {
          stateAttr:
            syncResponse && syncResponse.mismatchCount > 0
              ? 'error'
              : plexSyncFailed
              ? 'info'
              : 'success',
          details: detailLines,
          closeLabel: 'Close',
        });
      } catch (err) {
        console.error(err);
      } finally {
        if (refreshButton) {
          refreshButton.disabled = false;
        }
      }
    }

    async function checkSession() {
      try {
        const data = await api('/api/admin/session');
        csrfToken = data.csrfToken;
        state.authenticated = data.authenticated;
        state.twoFactorPending = Boolean(data && data.twoFactorPending);
        const timezoneValue =
          data && typeof data.timezone === 'string' ? data.timezone.trim() : '';
        state.timezone = timezoneValue ? timezoneValue : null;
        applyTwoFactorState(data && data.twoFactor ? data.twoFactor : null);
        applyAdminOnboardingState(data && data.onboarding ? data.onboarding : null);
        if (data.adminUsername) {
          state.adminUsername = data.adminUsername;
        } else if (!state.authenticated && !state.adminUsername) {
          state.adminUsername = 'admin';
        }
        if (state.authenticated) {
          render();
          await loadDashboardData();
          startDashboardAutoRefresh();
        } else {
          stopDashboardAutoRefresh();
          resetPendingTwoFactorSetup();
          state.settings = null;
          clearSettingsFormDirtyFlags();
          state.paypalPlan = null;
          state.paypalProduct = null;
          state.paypalPlanError = '';
          state.paypalPlanManageUrl = '';
          state.paypalPlanLoading = false;
          state.prospectShare = null;
          state.support = {
            threads: [],
            activeThreadId: null,
            includeResolved: false,
            error: '',
            loaded: false,
          };
          if (supportError) {
            supportError.textContent = '';
            supportError.hidden = true;
            delete supportError.dataset.state;
          }
          setSupportReplyStatusMessage('');
          renderSupportPanel();
        }
      } catch (err) {
        console.error(err);
        state.authenticated = false;
        state.twoFactorPending = false;
        setLoginStatus('Unable to verify your session. Please sign in again.', 'error');
      } finally {
        initialSessionValidationPending = false;
        render();
      }
    }

      function renderShareLinks() {
        if (!shareLinksPanel || !shareLinksTable) {
          return;
        }

        const links = Array.isArray(state.shareLinks) ? state.shareLinks : [];

        if (!state.authenticated || links.length === 0) {
          shareLinksPanel.classList.add('hidden');
          shareLinksPanel.hidden = true;
          shareLinksTable.innerHTML = '';
          if (activeLinksCount) {
            activeLinksCount.textContent = '0';
          }
          return;
        }

        shareLinksPanel.classList.remove('hidden');
        shareLinksPanel.hidden = false;
        shareLinksTable.innerHTML = '';
        if (activeLinksCount) {
          activeLinksCount.textContent = String(links.length);
        }

        const template = document.getElementById('share-link-row');
        if (!template) {
          return;
        }

        links.forEach((link) => {
          const clone = template.content.cloneNode(true);
          const row =
            clone.querySelector('.setup-link-row') || clone.querySelector('tr');
          if (!row) {
            console.error('Setup link row template is missing its row element.');
            return;
          }
          row.dataset.id = link.id;
          const ownerCell = clone.querySelector('.col-owner');
          const purposeCell = clone.querySelector('.col-purpose');
          const createdCell = clone.querySelector('.col-created');
          const expiresCell = clone.querySelector('.col-expires');
          const actionsCell =
            clone.querySelector('.setup-link-actions') ||
            clone.querySelector('.actions');
          if (
            !ownerCell ||
            !purposeCell ||
            !createdCell ||
            !expiresCell ||
            !actionsCell
          ) {
            console.error('Setup link row template is incomplete.');
            return;
          }

          const shareUrl = buildShareUrl(link);
          if (shareUrl) {
            const openLink = document.createElement('a');
            openLink.className = 'secondary link-open-button';
            openLink.href = shareUrl;
            openLink.target = '_blank';
            openLink.rel = 'noopener';
            openLink.textContent = 'Open';
            openLink.title = shareUrl;
            actionsCell.prepend(openLink);
          }

          const ownerName = (() => {
            if (link.donor) {
              return link.donor.name || link.donor.email || 'User';
            }
            if (link.prospect) {
              return link.prospect.name || link.prospect.email || 'Prospect';
            }
            return 'Unknown';
          })();

          const ownerMeta = [];
          if (link.donor && link.donor.email) {
            ownerMeta.push(escapeHtml(link.donor.email));
          } else if (link.prospect && link.prospect.email) {
            ownerMeta.push(escapeHtml(link.prospect.email));
          }
          const purposeLabel = link.donor
            ? link.donor.hadPreexistingAccess
              ? 'Imported member setup'
              : link.donor.courtesyAccess
              ? 'Courtesy setup'
              : link.donor.hasPassword
              ? 'Account recovery'
              : 'Account setup'
            : link.prospect
            ? 'New supporter'
            : 'Unassigned';
          const purposeTone = link.donor
            ? link.donor.hadPreexistingAccess
              ? 'import'
              : link.donor.courtesyAccess
              ? 'courtesy'
              : link.donor.hasPassword
              ? 'recovery'
              : 'subscriber'
            : 'prospect';

          ownerCell.innerHTML = '';
          const ownerHeading = document.createElement('div');
          ownerHeading.className = 'setup-link-owner-heading';
          const ownerStrong = document.createElement('strong');
          ownerStrong.textContent = ownerName;
          ownerHeading.append(ownerStrong);

          const ownerDetails = document.createElement('span');
          ownerDetails.className = 'subtle-text setup-link-owner-meta';
          ownerDetails.innerHTML = ownerMeta.join(' &middot; ');
          ownerCell.append(ownerHeading, ownerDetails);

          const purposeBadge = document.createElement('span');
          purposeBadge.className = 'setup-link-source';
          purposeBadge.dataset.source = purposeTone;
          purposeBadge.textContent = purposeLabel;
          purposeCell.appendChild(purposeBadge);

          createdCell.textContent = formatDateTime(link.createdAt);
          expiresCell.textContent = link.expiresAt
            ? formatDateTime(link.expiresAt)
            : 'No expiration';

          shareLinksTable.appendChild(clone);
        });
        if (typeof lucide !== 'undefined') {
          lucide.createIcons();
        }
      }

      if (togglePasswordVisibilityButton && loginPasswordInput) {
        togglePasswordVisibilityButton.addEventListener('click', () => {
          const shouldReveal = loginPasswordInput.type === 'password';
          loginPasswordInput.type = shouldReveal ? 'text' : 'password';
          togglePasswordVisibilityButton.textContent = shouldReveal ? 'Hide' : 'Show';
          togglePasswordVisibilityButton.setAttribute('aria-pressed', shouldReveal ? 'true' : 'false');
        });
      }

      if (loginForm) {
        const loginQueryParams = new URLSearchParams(window.location.search);
        const urlUsername = loginQueryParams.get('username');
        const urlPassword = loginQueryParams.get('password');
        if ((urlUsername || urlPassword) && loginUsernameInput && loginPasswordInput) {
          if (urlUsername) {
            loginUsernameInput.value = urlUsername;
          }
          if (urlPassword) {
            loginPasswordInput.value = urlPassword;
          }
          setLoginStatus('Credentials detected in URL; click Sign in to continue.');
        } else if (urlUsername || urlPassword) {
          setLoginStatus('Login credentials must be entered in the form.', 'error');
        }

        if (adminSetupForm) {
          adminSetupForm.addEventListener('submit', async (event) => {
            event.preventDefault();
            const username = adminSetupUsernameInput ? adminSetupUsernameInput.value.trim() : '';
            const password = adminSetupPasswordInput ? adminSetupPasswordInput.value : '';
            const confirmPassword = adminSetupConfirmPasswordInput
              ? adminSetupConfirmPasswordInput.value
              : '';

            if (!password) {
              setLoginStatus('Password is required.', 'error');
              return;
            }
            if (password !== confirmPassword) {
              setLoginStatus('Password and confirmation must match.', 'error');
              return;
            }
            if (password.trim().length < 12) {
              setLoginStatus('Password must be at least 12 characters long.', 'error');
              return;
            }

            setLoginStatus('Creating admin account...');
            if (adminSetupSubmitButton) {
              adminSetupSubmitButton.disabled = true;
            }

            try {
              await ensureCsrfToken();
              const response = await api('/api/admin/setup', {
                method: 'POST',
                body: {
                  username,
                  password,
                  confirmPassword,
                  setupCode: (document.getElementById('setup-code') || {}).value || '',
                },
              });
              csrfToken = response.csrfToken;
              state.authenticated = true;
              state.twoFactorPending = false;
              state.adminUsername = response.adminUsername || username || 'admin';
              applyTwoFactorState(response && response.twoFactor ? response.twoFactor : null);
              applyAdminOnboardingState(response && response.onboarding ? response.onboarding : null);
              const setupTimezone =
                response && typeof response.timezone === 'string'
                  ? response.timezone.trim()
                  : '';
              if (setupTimezone) {
                state.timezone = setupTimezone;
              }
              isSessionExpiring = false;
              loginRateLimitedUntil = null;
              await enterAdminWorkspace();
              setLoginStatus('');
            } catch (err) {
              setLoginStatus(
                err && err.message ? err.message : 'Failed to complete admin setup.',
                'error'
              );
            } finally {
              if (adminSetupSubmitButton) {
                adminSetupSubmitButton.disabled = false;
              }
            }
          });
        }

        loginForm.addEventListener('submit', async (event) => {
          event.preventDefault();
          if (!loginUsernameInput || !loginPasswordInput) {
            return;
          }

          // Reset session expiring flag to allow login attempt
          isSessionExpiring = false;

          // Check if we're still in rate limit cooldown
          if (loginRateLimitedUntil && Date.now() < loginRateLimitedUntil) {
            const remainingMinutes = Math.ceil((loginRateLimitedUntil - Date.now()) / 60000);
            setLoginStatus(
              `Too many login attempts. Please wait ${remainingMinutes} minute${remainingMinutes !== 1 ? 's' : ''} before trying again.`,
              'error'
            );
            return;
          }

          const username = loginUsernameInput.value.trim();
          const password = loginPasswordInput.value;
          if (!username) {
            setLoginStatus('Username is required', 'error');
            return;
          }
          if (!password) {
            setLoginStatus('Password is required', 'error');
            return;
          }
          setLoginStatus('Signing in...');
          if (loginSubmitButton) {
            loginSubmitButton.disabled = true;
          }
          try {
            await ensureCsrfToken();
            const response = await api('/api/admin/login', {
              method: 'POST',
              body: { username, password },
            });
            csrfToken = response.csrfToken;
            state.adminUsername = response.adminUsername || username;
            applyTwoFactorState(response && response.twoFactor ? response.twoFactor : null);
            applyAdminOnboardingState(response && response.onboarding ? response.onboarding : null);
            const loginTimezone =
              response && typeof response.timezone === 'string'
                ? response.timezone.trim()
                : '';
            if (loginTimezone) {
              state.timezone = loginTimezone;
            }
            loginPasswordInput.value = '';
            if (response && response.requiresTwoFactor) {
              state.authenticated = false;
              state.twoFactorPending = true;
              showLoginTotpForm();
              setLoginStatus('Enter the code from your authenticator app.');
            } else {
              state.authenticated = true;
              state.twoFactorPending = false;
              isSessionExpiring = false;
              loginRateLimitedUntil = null;
              await enterAdminWorkspace();
              setLoginStatus('');
            }
          } catch (err) {
            const errorMessage = err.message || 'Sign in failed';
            setLoginStatus(errorMessage, 'error');

            // If this is a rate limit error, set cooldown for 15 minutes
            if (errorMessage.toLowerCase().includes('too many')) {
              loginRateLimitedUntil = Date.now() + (15 * 60 * 1000); // 15 minutes
            }
          } finally {
            if (loginSubmitButton) {
              loginSubmitButton.disabled = false;
            }
          }
        });
      }

      if (supportIncludeResolved) {
        supportIncludeResolved.addEventListener('change', async () => {
          state.support.includeResolved = Boolean(supportIncludeResolved.checked);
          const success = await loadSupportRequests({ silent: true });
          if (success) {
            setSupportError('');
          } else {
            setSupportError('Failed to load support requests.', 'error');
          }
        });
      }

      if (supportSearch) supportSearch.addEventListener('input', () => {
        supportQuery = supportSearch.value.trim().toLowerCase();
        renderSupportPanel();
      });
      if (supportReplyTextarea) supportReplyTextarea.addEventListener('input', () => {
        if (state.support.activeThreadId) supportDrafts.set(state.support.activeThreadId, supportReplyTextarea.value);
      });
      document.getElementById('activity-search').addEventListener('input', event => {
        activityQuery = event.target.value.trim().toLowerCase();
        activityLimit = 20;
        renderEvents();
      });
      document.getElementById('activity-tone').addEventListener('change', event => {
        activityTone = event.target.value;
        activityLimit = 20;
        renderEvents();
      });
      document.getElementById('activity-reset').addEventListener('click', () => {
        activityQuery = '';
        activityTone = 'all';
        activityLimit = 20;
        document.getElementById('activity-search').value = '';
        document.getElementById('activity-tone').value = 'all';
        renderEvents();
      });
      document.getElementById('activity-show-more').addEventListener('click', () => {
        const previousCount = eventsList.children.length;
        activityLimit += 20;
        renderEvents();
        const nextEvent = eventsList.children[previousCount];
        if (nextEvent) {
          nextEvent.tabIndex = -1;
          nextEvent.focus({ preventScroll: true });
          nextEvent.scrollIntoView({ block: 'nearest' });
        }
      });
      document.getElementById('workspace-retry').addEventListener('click', async event => {
        const button = event.currentTarget;
        button.disabled = true;
        try { await loadDashboardData(); }
        finally { button.disabled = false; }
      });

      if (supportRefreshButton) {
        supportRefreshButton.addEventListener('click', async () => {
          if (supportRefreshButton.disabled) {
            return;
          }
          supportRefreshButton.disabled = true;
          supportRefreshButton.textContent = 'Refreshing…';
          try {
            const success = await loadSupportRequests();
            if (success) {
              showDashboardToast('Support requests refreshed.', 'success');
            } else {
              showDashboardToast('Support refresh failed. Use Refresh to try again.', 'error');
            }
          } finally {
            supportRefreshButton.disabled = false;
            supportRefreshButton.textContent = 'Refresh';
          }
        });
      }

      if (supportReplyForm) {
        supportReplyForm.addEventListener('submit', async (event) => {
          event.preventDefault();
          const threadId = state.support.activeThreadId;
          if (!threadId) {
            setSupportReplyStatusMessage('Select a support request first.', 'error');
            return;
          }
          const messageValue = supportReplyTextarea
            ? supportReplyTextarea.value.trim()
            : '';
          if (!messageValue) {
            setSupportReplyStatusMessage('Enter a reply before sending.', 'error');
            return;
          }
          setSupportReplyStatusMessage('Sending reply...', 'info');
          const previousDisabled = supportReplySubmit
            ? supportReplySubmit.disabled
            : false;
          if (supportReplySubmit) {
            supportReplySubmit.disabled = true;
          }
          try {
            const payload = await api(`/api/admin/support/${threadId}/replies`, {
              method: 'POST',
              body: {
                message: messageValue,
                authorName: state.adminUsername || 'Admin',
              },
            });
            if (payload && payload.thread && payload.thread.request) {
              supportDrafts.delete(threadId);
              updateSupportThreadInState(payload.thread);
              state.support.loaded = true;
              state.support.activeThreadId = payload.thread.request.id;
              renderSupportPanel();
              setSupportReplyStatusMessage('Reply sent!', 'success');
              scheduleStatusClear(supportReplyForm, 4000);
              showDashboardToast('Reply sent to supporter.', 'success');
            } else {
              throw new Error('Unexpected response from server.');
            }
          } catch (err) {
            const message =
              err && err.message ? err.message : 'Failed to send reply.';
            setSupportReplyStatusMessage(message, 'error');
          } finally {
            if (supportReplySubmit) {
              supportReplySubmit.disabled = previousDisabled;
            }
          }
        });
      }

      async function updateSupportResolution(resolved) {
        const threadId = state.support.activeThreadId;
        if (!threadId) {
          setSupportError('Select a support request first.', 'error');
          return false;
        }
        try {
          const payload = await api(`/api/admin/support/${threadId}/resolve`, {
            method: 'POST',
            body: { resolved },
          });
          if (payload && payload.thread && payload.thread.request) {
            updateSupportThreadInState(payload.thread);
            state.support.loaded = true;
            state.support.activeThreadId = payload.thread.request.id;
            renderSupportPanel();
            setSupportError('');
            showDashboardToast(
              resolved
                ? 'Support request marked resolved.'
                : 'Support request reopened.',
              'success'
            );
            return true;
          }
          throw new Error('Unexpected response from server.');
        } catch (err) {
          const message =
            err && err.message
              ? err.message
              : 'Failed to update support request.';
          setSupportError(message, 'error');
          return false;
        }
      }

      if (supportMarkResolvedButton) {
        supportMarkResolvedButton.addEventListener('click', async () => {
          if (supportMarkResolvedButton.disabled) {
            return;
          }
          supportMarkResolvedButton.disabled = true;
          if (supportReopenButton) {
            supportReopenButton.disabled = true;
          }
          try {
            await updateSupportResolution(true);
          } finally {
            supportMarkResolvedButton.disabled = false;
            if (supportReopenButton) {
              supportReopenButton.disabled = false;
            }
          }
        });
      }

      if (supportReopenButton) {
        supportReopenButton.addEventListener('click', async () => {
          if (supportReopenButton.disabled) {
            return;
          }
          supportReopenButton.disabled = true;
          if (supportMarkResolvedButton) {
            supportMarkResolvedButton.disabled = true;
          }
          try {
            await updateSupportResolution(false);
          } finally {
            supportReopenButton.disabled = false;
            if (supportMarkResolvedButton) {
              supportMarkResolvedButton.disabled = false;
            }
          }
        });
      }

      if (supportDeleteButton) {
        supportDeleteButton.addEventListener('click', async () => {
          if (supportDeleteButton.disabled) {
            return;
          }
          const threadId = state.support.activeThreadId;
          if (!threadId) {
            setSupportError('Select a support request first.', 'error');
            return;
          }
          const confirmed = await showConfirmModal(
            'Delete support thread',
            'Delete this support request and all messages? This action cannot be undone.'
          );
          if (!confirmed) {
            return;
          }
          supportDeleteButton.disabled = true;
          try {
            await api(`/api/admin/support/${threadId}`, { method: 'DELETE' });
            removeSupportThreadFromState(threadId);
            state.support.loaded = true;
            renderSupportPanel();
            setSupportError('');
            showDashboardToast('Support request deleted.', 'success');
          } catch (err) {
            const message =
              err && err.message
                ? err.message
                : 'Failed to delete support request.';
            setSupportError(message, 'error');
          } finally {
            supportDeleteButton.disabled = false;
          }
        });
      }

      logoutButton.addEventListener('click', async () => {
        try {
          await api('/api/admin/logout', { method: 'POST' });
        } finally {
          resetLibraryCatalogs();
          forgetDonorLibraries();
          stopDashboardAutoRefresh();
          setSessionToken(null);
          state.authenticated = false;
          setWorkspaceLoading(false);
          state.twoFactorPending = false;
          state.donors = [];
          state.shareLinks = [];
          state.events = [];
          state.settings = null;
          clearSettingsFormDirtyFlags();
          state.paypalPlan = null;
          state.paypalProduct = null;
          state.paypalPlanError = '';
          state.paypalPlanManageUrl = '';
          state.paypalPlanLoading = false;
          state.prospectShare = null;
          state.adminUsername = 'admin';
          applyTwoFactorState(null);
          applyAdminOnboardingState(null);
          resetPendingTwoFactorSetup();
          state.support = {
            threads: [],
            activeThreadId: null,
            includeResolved: false,
            error: '',
            loaded: false,
          };
          setSupportReplyStatusMessage('');
          setSupportError('');
          render();
        }
      });

      refreshButton.addEventListener('click', handleManualRefresh);
      document.querySelectorAll('[data-overview-action]').forEach(button => {
        button.addEventListener('click', () => openOverviewDestination(button.dataset.overviewAction));
      });
      document.getElementById('overview-refresh').addEventListener('click', async event => {
        const button = event.currentTarget;
        button.disabled = true;
        button.textContent = 'Refreshing…';
        try { await loadDashboardData(); }
        finally { button.disabled = false; button.textContent = 'Refresh overview'; }
      });

      if (prospectShareOpen) {
        prospectShareOpen.addEventListener('click', (event) => {
          openProspectShareModal(event.currentTarget);
        });
      }

      if (plexImportOpen) {
        plexImportOpen.addEventListener('click', () => {
          openPlexImportModal();
        });
      }
      if (plexImportClose) {
        plexImportClose.addEventListener('click', closePlexImportModal);
      }
      if (plexImportRefresh) {
        plexImportRefresh.addEventListener('click', refreshPlexImportCandidates);
      }
      if (plexImportForm) {
        plexImportForm.addEventListener('submit', async (event) => {
          event.preventDefault();
          await importSelectedPlexUsers();
        });
      }
      if (plexImportModal) {
        plexImportModal.addEventListener('click', (event) => {
          if (event.target === plexImportModal) closePlexImportModal();
        });
        plexImportModal.addEventListener('keydown', (event) => {
          if (window.MemberHubA11y) {
            window.MemberHubA11y.handleDialogKeydown(
              event,
              plexImportModal,
              closePlexImportModal
            );
          } else if (event.key === 'Escape') {
            closePlexImportModal();
          }
        });
      }

      if (prospectShareClose) {
        prospectShareClose.addEventListener('click', () => {
          closeProspectShareModal();
        });
      }

      if (prospectShareModal) {
        prospectShareModal.addEventListener('click', (event) => {
          if (event.target === prospectShareModal) {
            closeProspectShareModal();
          }
        });
        prospectShareModal.addEventListener('keydown', (event) => {
          if (window.MemberHubA11y) {
            window.MemberHubA11y.handleDialogKeydown(
              event,
              prospectShareModal,
              closeProspectShareModal
            );
          } else if (event.key === 'Escape') {
            closeProspectShareModal();
          }
        });
      }

      if (loginTotpForm) {
        loginTotpForm.addEventListener('submit', async (event) => {
          event.preventDefault();
          const code = loginTotpCodeInput ? loginTotpCodeInput.value.trim() : '';
          if (!code) {
            setLoginStatus('Authentication code is required.', 'error');
            return;
          }
          setLoginStatus('Verifying code...');
          isSessionExpiring = false;
          if (loginTotpSubmitButton) {
            loginTotpSubmitButton.disabled = true;
          }
          try {
            const response = await api('/api/admin/login/totp', {
              method: 'POST',
              body: { code },
            });
            csrfToken = response.csrfToken;
            state.authenticated = true;
            state.twoFactorPending = false;
            state.adminUsername = response.adminUsername || state.adminUsername;
            applyTwoFactorState(response && response.twoFactor ? response.twoFactor : null);
            applyAdminOnboardingState(response && response.onboarding ? response.onboarding : null);
            loginRateLimitedUntil = null;
            isSessionExpiring = false;
            await enterAdminWorkspace();
            setLoginStatus('');
          } catch (err) {
            setLoginStatus(err.message || 'Verification failed', 'error');
          } finally {
            if (loginTotpSubmitButton) {
              loginTotpSubmitButton.disabled = false;
            }
          }
        });
      }

      if (loginTotpCancelButton) {
        loginTotpCancelButton.addEventListener('click', async () => {
          try {
            await api('/api/admin/login/totp/cancel', { method: 'POST' });
          } catch (err) {
            console.error('Failed to cancel pending two-factor login', err);
          } finally {
            showLoginPasswordForm();
            setLoginStatus('');
          }
        });
      }

      if (prospectShareForm) {
        prospectShareForm.addEventListener('submit', async (event) => {
          event.preventDefault();
          await generateProspectShareLink({ regenerate: false });
        });
      }

      if (adminCredentialsForm) {
        adminCredentialsForm.addEventListener('submit', async (event) => {
          event.preventDefault();
          const usernameInput = adminCredentialsForm.querySelector("input[name='username']");
          const currentPasswordInput = adminCredentialsForm.querySelector(
            "input[name='currentPassword']"
          );
          const newPasswordInput = adminCredentialsForm.querySelector("input[name='newPassword']");
          const confirmPasswordInput = adminCredentialsForm.querySelector(
            "input[name='confirmPassword']"
          );

          const username = usernameInput ? usernameInput.value.trim() : '';
          const currentPassword = currentPasswordInput ? currentPasswordInput.value : '';
          const newPassword = newPasswordInput ? newPasswordInput.value : '';
          const confirmPassword = confirmPasswordInput ? confirmPasswordInput.value : '';

          if (!currentPassword) {
            setFormStatus(adminCredentialsForm, 'Current password is required.', 'error');
            return;
          }

          if (newPassword || confirmPassword) {
            if (newPassword !== confirmPassword) {
              setFormStatus(adminCredentialsForm, 'New passwords do not match.', 'error');
              return;
            }
            if (newPassword.trim().length < 12) {
              setFormStatus(
                adminCredentialsForm,
                'New password must be at least 12 characters long.',
                'error'
              );
              return;
            }
          }

          setFormStatus(adminCredentialsForm, 'Saving...', 'pending');
          const submitButton = adminCredentialsForm.querySelector("button[type='submit']");
          if (submitButton) {
            submitButton.disabled = true;
          }

          const payload = {
            currentPassword,
          };
          if (username) {
            payload.username = username;
          }
          if (newPassword) {
            payload.newPassword = newPassword;
            payload.confirmPassword = confirmPassword;
          }

          try {
            const response = await api('/api/admin/account', {
              method: 'PUT',
              body: payload,
            });
            if (response && response.username) {
              state.adminUsername = response.username;
            }
            setFormStatus(adminCredentialsForm, 'Admin credentials updated.', 'success');
            scheduleStatusClear(adminCredentialsForm, 4000);
            if (currentPasswordInput) {
              currentPasswordInput.value = '';
            }
            if (newPasswordInput) {
              newPasswordInput.value = '';
            }
            if (confirmPasswordInput) {
              confirmPasswordInput.value = '';
            }
          } catch (err) {
            setFormStatus(
              adminCredentialsForm,
              err && err.message ? err.message : 'Failed to update admin credentials.',
              'error'
            );
          } finally {
            if (submitButton) {
              submitButton.disabled = false;
            }
            renderAdminAccountPanel();
          }
        });
      }

      if (prospectShareRegenerate) {
        prospectShareRegenerate.addEventListener('click', async () => {
          await generateProspectShareLink({ regenerate: true });
        });
      }

      if (prospectShareCopy) {
        prospectShareCopy.addEventListener('click', async () => {
          const shareLink = state.prospectShare ? state.prospectShare.shareLink : null;
          const shareUrl = buildShareUrl(shareLink);
          if (!shareUrl) {
            return;
          }
          const copied = await copyTextToClipboard(shareUrl);
          if (copied) {
            setFormStatus(prospectShareForm, 'Setup link copied to clipboard!', 'success');
            scheduleStatusClear(prospectShareForm, 4000);
          } else {
            setFormStatus(
              prospectShareForm,
              `Copy this setup link manually: ${shareUrl}`,
              'success'
            );
          }
        });
      }

      async function beginTwoFactorSetup({ source = 'settings' } = {}) {
        const targetForm = adminTwoFactorForm;
        if (targetForm) {
          setFormStatus(targetForm, 'Generating QR code...', 'pending');
        }
        try {
          const response = await api('/api/admin/2fa/setup', { method: 'POST' });
          state.pendingTwoFactorSetup = response && response.setup ? response.setup : null;
          applyTwoFactorState(response && response.twoFactor ? response.twoFactor : state.adminTwoFactor);
          applyAdminOnboardingState(response && response.onboarding ? response.onboarding : state.adminOnboarding);
          if (adminTwoFactorQr && state.pendingTwoFactorSetup) {
            adminTwoFactorQr.src = state.pendingTwoFactorSetup.qrCodeDataUrl || '';
          }
          if (adminTwoFactorManualKey && state.pendingTwoFactorSetup) {
            adminTwoFactorManualKey.value = state.pendingTwoFactorSetup.manualEntryKey || '';
          }
          if (adminTwoFactorSetupPanel) {
            adminTwoFactorSetupPanel.classList.remove('hidden');
          }
          if (adminTwoFactorVerifyButton) {
            adminTwoFactorVerifyButton.disabled = !state.pendingTwoFactorSetup;
          adminTwoFactorVerifyButton.hidden = adminTwoFactorVerifyButton.disabled;
          }
          setFormStatus(adminTwoFactorForm, 'Scan the QR code, then enter the 6-digit code from your app.', 'success');
          renderAdminAccountPanel();
        } catch (err) {
          const message = err && err.message ? err.message : 'Failed to generate setup QR code.';
          if (targetForm) {
            setFormStatus(targetForm, message, 'error');
          }
        }
      }

      async function verifyTwoFactorSetup(code) {
        if (!code) {
          setFormStatus(adminTwoFactorForm, 'Authentication code is required.', 'error');
          return;
        }
        try {
          const response = await api('/api/admin/2fa/setup/verify', {
            method: 'POST',
            body: { code },
          });
          applyTwoFactorState(response && response.twoFactor ? response.twoFactor : null);
          applyAdminOnboardingState(response && response.onboarding ? response.onboarding : null);
          resetPendingTwoFactorSetup();
          render();
          setFormStatus(adminTwoFactorForm, 'Two-factor authentication enabled.', 'success');
          scheduleStatusClear(adminTwoFactorForm, 4000);
        } catch (err) {
          const message = err && err.message ? err.message : 'Failed to verify authentication code.';
          setFormStatus(adminTwoFactorForm, message, 'error');
        }
      }

      if (adminTwoFactorStartButton) {
        adminTwoFactorStartButton.addEventListener('click', async () => {
          await beginTwoFactorSetup();
        });
      }

      if (adminTwoFactorVerifyButton) {
        adminTwoFactorVerifyButton.addEventListener('click', async () => {
          const code = adminTwoFactorCode ? adminTwoFactorCode.value.trim() : '';
          await verifyTwoFactorSetup(code);
        });
      }

      if (adminTwoFactorDisableButton) {
        adminTwoFactorDisableButton.addEventListener('click', async () => {
          const currentPassword = window.prompt('Enter your current admin password to turn off 2FA:');
          if (currentPassword === null) {
            return;
          }
          try {
            const response = await api('/api/admin/2fa', {
              method: 'DELETE',
              body: { currentPassword },
            });
            applyTwoFactorState(response && response.twoFactor ? response.twoFactor : null);
            applyAdminOnboardingState(response && response.onboarding ? response.onboarding : state.adminOnboarding);
            resetPendingTwoFactorSetup();
            renderAdminAccountPanel();
            renderSetupChecklist();
            setFormStatus(adminTwoFactorForm, 'Two-factor authentication turned off.', 'success');
            scheduleStatusClear(adminTwoFactorForm, 4000);
          } catch (err) {
            setFormStatus(
              adminTwoFactorForm,
              err && err.message ? err.message : 'Failed to turn off 2FA.',
              'error'
            );
          }
        });
      }

      if (prospectShareReset) {
        prospectShareReset.addEventListener('click', () => {
          if (!prospectShareForm) {
            return;
          }
          prospectShareForm.reset();
          const idInput = prospectShareForm.querySelector('[name="prospectId"]');
          if (idInput) {
            idInput.value = '';
          }
          state.prospectShare = null;
          if (prospectShareResult) {
            prospectShareResult.classList.add('hidden');
          }
          if (prospectShareCopy) {
            prospectShareCopy.disabled = true;
          }
          if (prospectShareRegenerate) {
            prospectShareRegenerate.disabled = true;
          }
          if (prospectShareSummary) {
            prospectShareSummary.textContent = '';
          }
          if (prospectShareNote) {
            prospectShareNote.textContent = '';
          }
          setFormStatus(prospectShareForm, '');
          renderProspectSharePanel();
        });
      }

      const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

      // Keeps the lines whose count is non-zero.
      const countLines = (pairs) => pairs.filter(([count]) => count).map(([, text]) => text);

      function describeMovePreview({ target, label, activeProvider, counts }) {
        return [
          ...countLines([
            [activeProvider !== target, `${label} becomes the active server.`],
            [!counts.toInvite, `Every member with access is already on ${label} or has a pending invite.`],
            [counts.alreadyThere, `${plural(counts.alreadyThere, 'member')} already on ${label}.`],
            [counts.pending, `${plural(counts.pending, 'member')} already invited.`],
            [counts.missingEmail, `${plural(counts.missingEmail, 'member')} skipped: no email address.`],
          ]),
          'Access on the other server is not removed.',
        ].join(' ');
      }

      function describeMoveSummary(summary) {
        const { label } = summary;
        const serverEmailed = summary.serverEmailed || 0;
        let delivery = `${label} emails each one an invite to accept.`;
        if (summary.target === 'silo') {
          if (!serverEmailed) delivery = `Member Hub emailed each one their ${label} link.`;
          else if (serverEmailed >= summary.invited) delivery = `${label} emailed each one their invite.`;
          else delivery = `${label} emailed ${serverEmailed} of them their invite; Member Hub emailed the rest their link.`;
        }
        return [
          ...countLines([
            [summary.invited, `${plural(summary.invited, 'member')} invited. ${delivery}`],
            [summary.reactivated, `${plural(summary.reactivated, 'existing account')} re-enabled.`],
            [summary.alreadyThere, `${plural(summary.alreadyThere, 'member')} already on ${label}.`],
            [summary.pending, `${plural(summary.pending, 'member')} already had a pending invite.`],
            [
              summary.skipped,
              `${plural(summary.skipped, 'member')} not selected. Move again to invite them later.`,
            ],
          ]),
          ...summary.missingEmail.map(
            (item) => `Skipped ${item.name || `subscriber #${item.donorId}`}: no email address.`
          ),
          ...summary.failures.map((item) => `Could not invite ${item.email}: ${item.error}`),
          ...summary.emailFailures.map(
            (item) => `Invited ${item.email}, but the email failed: ${item.error}. Use Resend on their row.`
          ),
        ];
      }

      const mediaServerMove = document.getElementById('media-server-move');

      /**
       * The move confirmation: a checklist of members to invite, with those
       * who have access on the current server ticked. Resolves to the chosen
       * subscriber ids, or null when cancelled.
       */
      function showMoveMembersModal(preview) {
        const { label, target, activeProvider, sourceLabel, sourceChecked } = preview;
        const candidates = Array.isArray(preview.candidates) ? preview.candidates : [];
        const groups = sourceChecked
          ? [
              {
                title: `Have access on ${sourceLabel} now`,
                checked: true,
                members: candidates.filter((item) => item.hasCurrentAccess),
              },
              {
                title: `No access on ${sourceLabel} yet`,
                hint: 'Entitled to access but never joined. Tick anyone you want invited.',
                checked: false,
                members: candidates.filter((item) => !item.hasCurrentAccess),
              },
            ]
          : [
              {
                title: 'Members to invite',
                hint: `Could not check who is on ${sourceLabel} right now, so everyone is ticked.`,
                checked: true,
                members: candidates,
              },
            ];

        const rowMarkup = (item, checked) => `
          <label class="move-member" data-search="${escapeHtml(`${item.name} ${item.email}`.toLowerCase())}">
            <input type="checkbox" value="${escapeHtml(String(item.donorId))}" ${checked ? 'checked' : ''} />
            <span class="move-member-name">${escapeHtml(item.name || item.email)}</span>
            ${item.name ? `<span class="move-member-email">${escapeHtml(item.email)}</span>` : ''}
          </label>`;
        const groupMarkup = groups
          .filter((group) => group.members.length)
          .map(
            (group) => `
              <fieldset class="move-group">
                <legend>${escapeHtml(group.title)} (${group.members.length})</legend>
                ${group.hint ? `<p class="move-group-hint">${escapeHtml(group.hint)}</p>` : ''}
                ${group.members.map((item) => rowMarkup(item, group.checked)).join('')}
              </fieldset>`
          )
          .join('');
        const pickerMarkup = candidates.length
          ? `
            <div class="move-picker">
              <div class="move-picker-tools">
                <strong>Choose who to invite to ${escapeHtml(label)}</strong>
                <span class="move-picker-buttons">
                  <button type="button" class="secondary move-select" data-move-select="all">All</button>
                  <button type="button" class="secondary move-select" data-move-select="none">None</button>
                  ${sourceChecked ? `<button type="button" class="secondary move-select" data-move-select="current">Only current</button>` : ''}
                </span>
              </div>
              ${candidates.length > 8 ? '<input type="search" class="move-filter" placeholder="Filter by name or email" aria-label="Filter members" />' : ''}
              <div class="move-list">${groupMarkup}</div>
            </div>`
          : '';

        return new Promise((resolve) => {
          const backdrop = document.createElement('div');
          backdrop.className = 'confirm-backdrop';
          backdrop.setAttribute('role', 'dialog');
          backdrop.setAttribute('aria-modal', 'true');
          backdrop.setAttribute('aria-labelledby', 'move-modal-title');
          backdrop.innerHTML = `
            <div class="confirm-panel move-panel">
              <div>
                <h3 id="move-modal-title">${escapeHtml(`Move members to ${label}?`)}</h3>
                <p>${escapeHtml(describeMovePreview(preview))}</p>
              </div>
              ${pickerMarkup}
              <div class="confirm-actions">
                <button type="button" class="secondary confirm-cancel">Cancel</button>
                <button type="button" class="primary confirm-ok"></button>
              </div>
            </div>`;

          const boxes = () => [...backdrop.querySelectorAll('.move-list input[type="checkbox"]')];
          const okButton = backdrop.querySelector('.confirm-ok');
          const switching = activeProvider !== target;
          const updateButton = () => {
            const count = boxes().filter((box) => box.checked).length;
            if (count) {
              okButton.textContent = `Invite ${plural(count, 'member')}`;
            } else {
              okButton.textContent = switching ? `Switch to ${label} only` : 'Nothing to do';
            }
            okButton.disabled = !count && !switching;
          };

          let settled = false;
          const cleanup = (result) => {
            if (settled) return;
            settled = true;
            if (window.MemberHubA11y) window.MemberHubA11y.deactivateDialog(backdrop);
            backdrop.remove();
            resolve(result);
          };

          backdrop.addEventListener('change', updateButton);
          backdrop.querySelectorAll('[data-move-select]').forEach((button) => {
            button.addEventListener('click', () => {
              const mode = button.dataset.moveSelect;
              const current = new Set(
                candidates.filter((item) => item.hasCurrentAccess).map((item) => String(item.donorId))
              );
              boxes().forEach((box) => {
                box.checked = mode === 'all' || (mode === 'current' && current.has(box.value));
              });
              updateButton();
            });
          });
          const filter = backdrop.querySelector('.move-filter');
          if (filter) {
            filter.addEventListener('input', () => {
              const query = filter.value.trim().toLowerCase();
              backdrop.querySelectorAll('.move-member').forEach((row) => {
                row.hidden = Boolean(query) && !row.dataset.search.includes(query);
              });
            });
          }
          backdrop.querySelector('.confirm-cancel').addEventListener('click', () => cleanup(null));
          okButton.addEventListener('click', () =>
            cleanup(boxes().filter((box) => box.checked).map((box) => Number(box.value)))
          );
          backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) cleanup(null);
          });
          backdrop.addEventListener('keydown', (e) => {
            if (window.MemberHubA11y) window.MemberHubA11y.handleDialogKeydown(e, backdrop, () => cleanup(null));
            else if (e.key === 'Escape') cleanup(null);
          });

          updateButton();
          document.body.appendChild(backdrop);
          const focusTarget = backdrop.querySelector('.confirm-cancel');
          if (window.MemberHubA11y) window.MemberHubA11y.activateDialog(backdrop, focusTarget);
          else focusTarget.focus();
        });
      }

      async function moveMembers(target) {
        const label = MEDIA_SERVER_LABELS[target] || target;
        setFormStatus(mediaServerMove, `Checking ${label} members…`);
        const preview = await api(`/api/admin/media-server/move?target=${encodeURIComponent(target)}`);
        setFormStatus(mediaServerMove, '');
        const donorIds = await showMoveMembersModal(preview);
        if (!donorIds) {
          return;
        }
        setFormStatus(
          mediaServerMove,
          donorIds.length ? `Moving members to ${label}. This can take a minute…` : `Switching to ${label}…`
        );
        const { summary } = await api('/api/admin/media-server/move', {
          method: 'POST',
          body: { target, donorIds },
        });
        const problems = summary.failed + summary.emailFailed;
        setFormStatus(
          mediaServerMove,
          problems
            ? `Moved to ${label} with ${plural(problems, 'problem')}. See the details.`
            : `Done. ${label} is the active server.`,
          problems ? 'error' : 'success'
        );
        loadDashboardData().catch(() => {});
        await showNoticeModal(
          problems ? `Moved to ${label}, with problems` : `Members moved to ${label}`,
          summary.switched ? `${label} is now the active server.` : `${label} was already the active server.`,
          { details: describeMoveSummary(summary), stateAttr: problems ? 'warning' : 'success' }
        );
      }

      if (mediaServerMove) {
        mediaServerMove.addEventListener('click', async (event) => {
          const button = event.target.closest('button[data-move-target]');
          if (!button) {
            return;
          }
          const buttons = mediaServerMove.querySelectorAll('button[data-move-target]');
          buttons.forEach((item) => { item.disabled = true; });
          try {
            await moveMembers(button.dataset.moveTarget);
          } catch (err) {
            setFormStatus(mediaServerMove, err.message || 'Failed to move members', 'error');
          } finally {
            buttons.forEach((item) => { item.disabled = false; });
          }
        });
      }

      const mediaServerProviderSelect = document.getElementById(
        'media-server-provider'
      );
      if (mediaServerProviderSelect) {
        mediaServerProviderSelect.addEventListener('change', () =>
          renderMediaServerForms()
        );
      }

      settingsForms.forEach((form) => {
        const handleDirty = () => markSettingsFormDirty(form);
        form.addEventListener('input', handleDirty);
        form.addEventListener('change', handleDirty);
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const group = form.dataset.group;
          if (!group) {
            return;
          }
          const payload = getFormPayload(form);
          const submitButton = form.querySelector("button[type='submit']");
          try {
            if (submitButton) {
              submitButton.disabled = true;
            }
            setFormStatus(form, 'Saving...');
            const response = await api(`/api/admin/settings/${group}`, {
              method: 'PUT',
              body: payload,
            });
            if (!state.settings) {
              state.settings = {};
            }
            state.settings[group] = response.settings || {};
            if (response.health) {
              state.settings.health = response.health;
            }
            delete form.dataset.dirty;
            if (group === 'paypal') {
              await loadPaypalPlan();
            }
            renderSettings();
            if (group === 'mediaServer' && typeof loadDashboardData === 'function') {
              loadDashboardData().catch(() => {});
            }
            setFormStatus(
              form,
              group === 'mediaServer'
                ? `Saved. ${serverName()} is now the active media server.`
                : 'Saved. Run the connection test to mark this service verified.',
              'success'
            );
            scheduleStatusClear(form);
          } catch (err) {
            setFormStatus(form, err.message || 'Failed to save settings', 'error');
          } finally {
            if (submitButton) {
              submitButton.disabled = false;
            }
          }
        });

        form.addEventListener('click', async (event) => {
          const button = event.target.closest('button[data-action]');
          if (!button) {
            return;
          }
          const action = button.dataset.action;
          if (!action) {
            return;
          }
          event.preventDefault();
          const group = form.dataset.group;
          if (!group) {
            return;
          }

          if (action === 'test') {
            const payload = getFormPayload(form);
            const previousDisabledState = button.disabled;
            try {
              button.disabled = true;
              setFormStatus(form, 'Saving and testing...');
              const saveResponse = await api(
                `/api/admin/settings/${group}`,
                {
                  method: 'PUT',
                  body: payload,
                }
              );
              if (!state.settings) {
                state.settings = {};
              }
              state.settings[group] = saveResponse.settings || {};
              if (saveResponse.health) {
                state.settings.health = saveResponse.health;
              }
              delete form.dataset.dirty;
              const response = await api(`/api/admin/settings/${group}/test`, {
                method: 'POST',
                body: saveResponse.settings || payload,
              });
              if (response.health) {
                state.settings.health = response.health;
              }
              const result = response.result || {};
              const message =
                result.message ||
                response.message ||
                'Settings test completed successfully.';
              setFormStatus(form, message, 'success');
              if (group === 'plex' || group === 'silo') {
                loadLibraryCatalog(group, { force: true });
              }
              renderServiceSummary();
              renderSetupChecklist();
              scheduleStatusClear(form);
            } catch (err) {
              if (err && err.payload && err.payload.health) {
                if (!state.settings) {
                  state.settings = {};
                }
                state.settings.health = err.payload.health;
              }
              renderServiceSummary();
              renderSetupChecklist();
              setFormStatus(
                form,
                err.message || 'Failed to verify settings',
                'error'
              );
            } finally {
              button.disabled = previousDisabledState;
            }
            return;
          }

          if (action === 'test-ups') {
            const payload = getFormPayload(form);
            const previousDisabledState = button.disabled;
            try {
              button.disabled = true;
              setFormStatus(form, 'Sending UPS test email...');
              const response = await api('/api/admin/automation/ups/test', {
                method: 'POST',
                body: payload,
              });
              setFormStatus(
                form,
                response.message || 'UPS test email sent successfully.',
                'success'
              );
              scheduleStatusClear(form);
            } catch (err) {
              setFormStatus(
                form,
                err.message || 'Failed to send UPS test email.',
                'error'
              );
            } finally {
              button.disabled = previousDisabledState;
            }
            return;
          }

          if (action === 'test-ups-shutdown') {
            const payload = getFormPayload(form);
            const previousDisabledState = button.disabled;
            try {
              button.disabled = true;
              setFormStatus(form, 'Sending UPS shutdown test email...');
              const response = await api('/api/admin/automation/ups/test', {
                method: 'POST',
                body: {
                  ...payload,
                  event: 'shutdown_imminent',
                },
              });
              setFormStatus(
                form,
                response.message || 'UPS shutdown test email sent successfully.',
                'success'
              );
              scheduleStatusClear(form);
            } catch (err) {
              setFormStatus(
                form,
                err.message || 'Failed to send UPS shutdown test email.',
                'error'
              );
            } finally {
              button.disabled = previousDisabledState;
            }
            return;
          }

          if (action === 'send-announcement-email') {
            const values = getFormPayload(form);
            const title =
              typeof values.bannerTitle === 'string'
                ? values.bannerTitle.trim()
                : '';
            const bodyText =
              typeof values.bannerBody === 'string'
                ? values.bannerBody.trim()
                : '';

            if (!title || !bodyText) {
              showDashboardToast(
                'Add a banner title and message before emailing supporters.',
                'error'
              );
              return;
            }

            const confirmed = await showConfirmModal(
              'Send announcement email',
              'This will email the current announcement to all supporters with an email address on file. Continue?'
            );
            if (!confirmed) {
              return;
            }

            const previousDisabledState = button.disabled;
            try {
              button.disabled = true;
              setFormStatus(form, 'Sending announcement email...');
              const response = await api('/api/admin/announcements/email', {
                method: 'POST',
                body: values,
              });
              const sentCount = response.sent || 0;
              const toastMessage =
                sentCount === 1
                  ? 'Announcement email sent to 1 supporter.'
                  : `Announcement email sent to ${sentCount} supporters.`;
              showDashboardToast(toastMessage, 'success');
              setFormStatus(form, 'Announcement email sent!', 'success');
              scheduleStatusClear(form);
            } catch (err) {
              const message =
                err && err.message
                  ? err.message
                  : 'Failed to send announcement email.';
              showDashboardToast(message, 'error');
              setFormStatus(form, message, 'error');
            } finally {
              button.disabled = previousDisabledState;
            }
            return;
          }

        });
      });

      if (subscribersTable) {
        subscribersTable.addEventListener('click', async (event) => {
          const toggle = event.target.closest('[data-menu-toggle]');
          if (toggle) {
            const menu = toggle.closest('.action-menu');
            toggleSubscriberActionMenu(menu);
            return;
          }
  
          const button = event.target.closest('button[data-action]');
          if (!button) return;
          const row = event.target.closest('.setup-link-row');
          const donorId = row && row.dataset.id;
          if (!donorId) return;
          const action = button.dataset.action;
          const menu = button.closest('.action-menu');
          if (menu) {
            closeSubscriberActionMenu(menu);
          }
          button.disabled = true;
          let requiresReload = true;
          try {
            if (action === 'invite') {
              requiresReload = false;
              const response = await api(`/api/admin/subscribers/${donorId}/invite`, {
                method: 'POST',
              });
              if (response && response.plex) {
                state.plex = response.plex;
              }
              if (response && response.donor) {
                const donors = Array.isArray(state.donors) ? [...state.donors] : [];
                const index = donors.findIndex(
                  (item) => String(item.id) === String(response.donor.id)
                );
                if (index !== -1) {
                  donors[index] = { ...donors[index], ...response.donor };
                } else {
                  donors.push(response.donor);
                }
                state.donors = donors;
              } else {
                requiresReload = true;
              }
              const inviteMessage =
                (response && response.message) || `${serverName()} invite created successfully.`;
              showDashboardToast(inviteMessage, (response && response.info) ? 'info' : 'success');
            } else if (action === 'share' || action === 'share-generate') {
              const regenerate = action === 'share-generate' ? true : event.shiftKey;
              const options = { method: 'POST' };
              if (regenerate) {
                options.body = { regenerate: true };
              }
              const response = await api(
                `/api/admin/subscribers/${donorId}/share-link`,
                options
              );
              const shareLink = response.shareLink || {};
              const configuredBase = getPublicBaseUrl();
              const origin =
                configuredBase || window.location.origin.replace(/\/$/, '');
              const shareUrl =
                shareLink.url ||
                (shareLink.token ? `${origin}/share/${shareLink.token}` : '');
              if (!shareUrl) {
                throw new Error('Unable to determine setup link URL');
              }
              await copyShareUrlWithFeedback(
                shareUrl,
                action === 'share-generate'
                  ? 'New setup link created and copied to clipboard.'
                  : regenerate
                    ? 'Setup link regenerated and copied to clipboard.'
                    : 'Setup link copied to clipboard.'
              );
            } else if (action === 'courtesy-access') {
              requiresReload = false;
              await toggleCourtesyAccess(button, donorId);
            } else if (action === 'refresh') {
              requiresReload = false;
              const response = await api(`/api/admin/subscribers/${donorId}/refresh`, {
                method: 'POST',
              });
              const normalizedError =
                typeof response.error === 'string' ? response.error : '';
              const donors = Array.isArray(state.donors) ? [...state.donors] : [];
              const index = donors.findIndex(
                (item) => String(item.id) === String(donorId)
              );
              if (index !== -1) {
                const updatedDonor = response.donor || null;
                donors[index] = {
                  ...donors[index],
                  ...(updatedDonor || {}),
                  paypalRefreshError: normalizedError,
                };
              }
              state.donors = donors;
            } else if (action === 'extend-trial') {
              const days = promptTrialExtensionDays();
              if (days === null) {
                return;
              }
              requiresReload = false;
              const response = await api(
                `/api/admin/subscribers/${donorId}/extend-trial`,
                {
                  method: 'POST',
                  body: { days },
                }
              );
              if (response && response.plex) {
                state.plex = response.plex;
              }
              if (!mergeDonorIntoState(response && response.donor)) {
                requiresReload = true;
              }
              showDashboardToast(
                (response && response.message) || 'Trial extended successfully.',
                'success'
              );
            } else if (action === 'resend') {
              const response = await api(`/api/admin/subscribers/${donorId}/email`, {
                method: 'POST',
              });
              showDashboardToast(
                (response && response.message) || 'Invite email resent.',
                'success'
              );
            } else if (action === 'setup-email') {
              const response = await api(
                `/api/admin/subscribers/${donorId}/setup-email`,
                { method: 'POST' }
              );
              showDashboardToast(
                (response && response.message) || 'Setup email sent successfully.',
                'success'
              );
            } else if (action === 'revoke') {
              const creator = getInviteCreatorDetails(
                button.dataset.inviteCreator || 'unknown'
              );
              if (!(await showConfirmModal(`Revoke ${serverName()} invite`, `${creator.label}. Revoke the latest ${serverName()} invite for this subscriber? The recipient will lose access to that invite URL.`))) {
                return;
              }
              await api(`/api/admin/subscribers/${donorId}/revoke`, { method: 'POST' });
            } else if (action === 'revoke-plex') {
              if (!(await showConfirmModal(`Revoke ${serverName()} access`, `This will remove the subscriber's access to your ${serverName()} server. They will need a new invite to regain access.`))) {
                button.disabled = false;
                return;
              }
              requiresReload = false;
              const response = await api(`/api/admin/subscribers/${donorId}/revoke-plex`, {
                method: 'POST',
              });
              if (response && response.plex) {
                state.plex = response.plex;
              }
              if (response && response.donor) {
                const donors = Array.isArray(state.donors) ? [...state.donors] : [];
                const index = donors.findIndex((item) => String(item.id) === String(response.donor.id));
                if (index !== -1) {
                  donors[index] = { ...donors[index], ...response.donor };
                }
                state.donors = donors;
              } else {
                requiresReload = true;
              }
              const successMessage = (response && response.message) || `${serverName()} access revoked successfully.`;
              // The member is still a Plex friend: keep the notice up long
              // enough to act on.
              if (response && response.unfriendError) {
                showDashboardToast(successMessage, 'error', 10000);
              } else {
                showDashboardToast(successMessage, 'success');
              }
            } else if (action === 'remove') {
              if (!(await showConfirmModal('Remove subscriber', `This permanently deletes the subscriber and related local invites, payments, and setup links. Their ${serverName()} access will remain active. Use “Revoke ${serverName()} access” separately if you also want to remove them from ${serverName()}.`))) {
                return;
              }
              const response = await api(
                `/api/admin/subscribers/${donorId}`,
                { method: 'DELETE' }
              );
              showDashboardToast(
                (response && response.message) ||
                  `Subscriber removed. ${serverName()} access was preserved.`,
                'success'
              );
            }
            if (requiresReload) {
              await loadDashboardData();
            } else {
              render();
            }
          } catch (err) {
            console.error(err);
            showDashboardToast(err.message || 'Action failed', 'error', 6000);
          } finally {
            button.disabled = false;
          }
        });
      }

      if (shareLinksTable) {
        shareLinksTable.addEventListener('click', async (event) => {
          const button = event.target.closest('button[data-action]');
          if (!button) {
            return;
          }
          const row = event.target.closest('.setup-link-row, tr');
          const linkId = row && row.dataset.id;
          if (!linkId) {
            return;
          }
          const action = button.dataset.action;
          const links = Array.isArray(state.shareLinks) ? state.shareLinks : [];
          const link = links.find((item) => String(item.id) === String(linkId));
          if (!link) {
            showDashboardToast('Unable to locate this setup link.', 'error');
            return;
          }

          if (action === 'copy') {
            const shareUrl = buildShareUrl(link);
            if (!shareUrl) {
              showDashboardToast(
                'This setup link does not have a shareable URL yet.',
                'error'
              );
              return;
            }
            await copyShareUrlWithFeedback(
              shareUrl,
              'Setup link copied to clipboard.'
            );
            return;
          }

          if (action === 'remove') {
            const confirmation = await showConfirmModal(
              'Remove setup link',
              'Remove this setup link? Anyone with the URL will lose access to that setup page.'
            );
            if (!confirmation) {
              return;
            }
            const previousDisabledState = button.disabled;
            try {
              button.disabled = true;
              await api(`/api/admin/share-links/${linkId}`, { method: 'DELETE' });
              await refreshShareLinks();
              renderShareLinks();
            } catch (err) {
              showDashboardToast(err.message || 'Failed to remove setup link.', 'error');
            } finally {
              button.disabled = previousDisabledState;
            }
          }
        });
      }

      document.addEventListener('click', (event) => {
        if (!openSubscriberActionMenu) {
          return;
        }
        if (event.target.closest('.action-menu') === openSubscriberActionMenu) {
          return;
        }
        closeSubscriberActionMenu();
      });

      document.addEventListener('focusin', (event) => {
        if (!openSubscriberActionMenu) {
          return;
        }
        if (event.target.closest('.action-menu') === openSubscriberActionMenu) {
          return;
        }
        closeSubscriberActionMenu();
      });

      document.addEventListener('keydown', (event) => {
        if (!openSubscriberActionMenu) {
          return;
        }
        if (event.key === 'Escape') {
          closeSubscriberActionMenu(null, { focusToggle: true });
          return;
        }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
          return;
        }
        const menuItems = Array.from(
          openSubscriberActionMenu.querySelectorAll(
            '.action-menu-panel [role="menuitem"]:not(:disabled)'
          )
        );
        if (menuItems.length === 0) {
          return;
        }
        event.preventDefault();
        const currentIndex = menuItems.indexOf(document.activeElement);
        let nextIndex = currentIndex;
        if (event.key === 'Home') {
          nextIndex = 0;
        } else if (event.key === 'End') {
          nextIndex = menuItems.length - 1;
        } else if (event.key === 'ArrowDown') {
          nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % menuItems.length;
        } else if (event.key === 'ArrowUp') {
          nextIndex =
            currentIndex < 0
              ? menuItems.length - 1
              : (currentIndex - 1 + menuItems.length) % menuItems.length;
        }
        menuItems[nextIndex].focus();
      });

      // Master-detail donors view event listeners
      if (donorsFilterTabs) {
        donorsFilterTabs.forEach(tab => {
          tab.addEventListener('click', () => {
            currentFilter = tab.dataset.filter;
            currentDonorPage = 1;
            donorsFilterTabs.forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            renderDonorsList();
          });
        });
      }

      if (donorsSearchInput) {
        donorsSearchInput.addEventListener('input', (e) => {
          searchQuery = e.target.value.trim();
          currentDonorPage = 1;
          renderDonorsList();
        });
      }

      if (donorsStatusFilter) {
        donorsStatusFilter.addEventListener('change', (event) => {
          currentFilter = event.target.value;
          currentDonorPage = 1;
          renderDonorsList();
        });
      }

      if (donorsAccessFilter) {
        donorsAccessFilter.addEventListener('change', (event) => {
          currentAccessFilter = event.target.value;
          currentDonorPage = 1;
          renderDonorsList();
        });
      }

      if (donorsSort) {
        donorsSort.addEventListener('change', (event) => {
          currentSort = event.target.value;
          currentDonorPage = 1;
          renderDonorsList();
        });
      }
      if (donorsReviewFilter) donorsReviewFilter.addEventListener('change', () => {
        currentReviewFilter = donorsReviewFilter.value;
        currentDonorPage = 1;
        renderDonorsList();
      });
      if (donorsClearFilters) donorsClearFilters.addEventListener('click', resetSubscriberFilters);
      // Use the space below the actual toolbar, rather than a fraction of the
      // whole viewport. Document coordinates keep this stable while scrolling.
      let workspaceSizeFrame = null;
      function scheduleSubscriberWorkspaceSize() {
        if (workspaceSizeFrame !== null) return;
        workspaceSizeFrame = window.requestAnimationFrame(() => {
          workspaceSizeFrame = null;
          if (!donorsLayout || !donorsLayout.getClientRects().length) return;
          const top = Math.ceil(donorsLayout.getBoundingClientRect().top + window.scrollY);
          const available = window.innerHeight - top - 20;
          const pageOptions = document.querySelector('.subscriber-page-options');
          const subscriberPagination = document.getElementById('subscriber-pagination');
          const controlsHeight = (pageOptions ? pageOptions.offsetHeight : 0)
            + (subscriberPagination ? subscriberPagination.offsetHeight : 0);
          const fit = detailDesktop.matches && window.innerHeight >= 700
            && available >= Math.max(280, controlsHeight + 140);
          donorsLayout.style.setProperty('--subscriber-workspace-height', `${Math.max(280, available)}px`);
          donorsLayout.classList.toggle('fits-viewport', fit);
        });
      }
      if (donorsLayout && typeof ResizeObserver !== 'undefined') {
        const workspaceObserver = new ResizeObserver(scheduleSubscriberWorkspaceSize);
        ['#dashboard-view-donors', '.container > header', '#workspace-load-error',
          '.subscriber-list-toolbar', '.subscriber-review-bar', '.subscriber-page-options',
          '#subscriber-pagination'].forEach(selector => {
          const element = document.querySelector(selector);
          if (element) workspaceObserver.observe(element);
        });
        window.addEventListener('resize', scheduleSubscriberWorkspaceSize);
      }
      detailDesktop.addEventListener('change', () => {
        document.querySelectorAll('.donor-card').forEach(card => card.setAttribute('aria-haspopup', detailDesktop.matches ? 'false' : 'dialog'));
        if (!donorDetailModal || donorDetailModal.hidden) return;
        if (window.MemberHubA11y) window.MemberHubA11y.deactivateDialog(donorDetailModal);
        syncDonorDetailMode();
        if (!detailDesktop.matches && window.MemberHubA11y) window.MemberHubA11y.activateDialog(donorDetailModal, donorDetailClose);
      });

      function changeSubscriberPage(page) {
        const totalPages = Math.max(1, Math.ceil(getFilteredDonors().length / donorsPerPage));
        currentDonorPage = Math.min(Math.max(page, 1), totalPages);
        renderDonorsList();
        if (donorsList) {
          const narrow = window.matchMedia('(max-width: 768px)').matches;
          if (narrow) donorsList.focus({ preventScroll: true });
          donorsList.scrollIntoView({ block: narrow ? 'start' : 'nearest', behavior: 'instant' });
        }
      }

      subscriberPageButtons.forEach(button => {
        button.addEventListener('click', () => {
          const totalPages = Math.max(1, Math.ceil(getFilteredDonors().length / donorsPerPage));
          const pages = { first: 1, previous: currentDonorPage - 1, next: currentDonorPage + 1, last: totalPages };
          changeSubscriberPage(pages[button.dataset.subscriberPage]);
        });
      });
      document.getElementById('subscriber-page-form')?.addEventListener('submit', event => {
        event.preventDefault();
        if (subscriberPageInput && Number.isInteger(subscriberPageInput.valueAsNumber)) {
          changeSubscriberPage(subscriberPageInput.valueAsNumber);
        }
      });
      subscriberPageSize?.addEventListener('change', () => {
        const size = Number(subscriberPageSize.value);
        if (![15, 30, 50].includes(size)) return;
        const firstVisibleIndex = (currentDonorPage - 1) * donorsPerPage;
        donorsPerPage = size;
        changeSubscriberPage(Math.floor(firstVisibleIndex / donorsPerPage) + 1);
      });

      // Donor detail action buttons
      if (donorDetailActions) {
        donorDetailActions.addEventListener('click', async (event) => {
          const button = event.target.closest('button[data-action]');
          if (!button) return;

          const action = button.dataset.action;
          const donorId = button.dataset.donorId;
          if (!donorId) return;

          button.disabled = true;
          let requiresReload = true;

          try {
            if (action === 'invite') {
              requiresReload = false;
              const response = await api(`/api/admin/subscribers/${donorId}/invite`, {
                method: 'POST',
              });
              if (response && response.plex) {
                state.plex = response.plex;
              }
              if (response && response.donor) {
                const donors = Array.isArray(state.donors) ? [...state.donors] : [];
                const index = donors.findIndex(item => String(item.id) === String(response.donor.id));
                if (index !== -1) {
                  donors[index] = { ...donors[index], ...response.donor };
                } else {
                  donors.push(response.donor);
                }
                state.donors = donors;
              } else {
                requiresReload = true;
              }
              const inviteMessage = (response && response.message) || `${serverName()} invite created successfully.`;
              showDashboardToast(inviteMessage, (response && response.info) ? 'info' : 'success');
            } else if (action === 'share' || action === 'share-generate') {
              const regenerate = action === 'share-generate' ? true : event.shiftKey;
              const options = { method: 'POST' };
              if (regenerate) {
                options.body = { regenerate: true };
              }
              const response = await api(`/api/admin/subscribers/${donorId}/share-link`, options);
              const shareLink = response.shareLink || {};
              const configuredBase = getPublicBaseUrl();
              const origin = configuredBase || window.location.origin.replace(/\/$/, '');
              const shareUrl = shareLink.url || (shareLink.token ? `${origin}/share/${shareLink.token}` : '');
              if (!shareUrl) {
                throw new Error('Unable to determine setup link URL');
              }
              await copyShareUrlWithFeedback(
                shareUrl,
                action === 'share-generate'
                  ? 'New setup link created and copied to clipboard.'
                  : regenerate
                    ? 'Setup link regenerated and copied to clipboard.'
                    : 'Setup link copied to clipboard.'
              );
            } else if (action === 'courtesy-access') {
              requiresReload = false;
              await toggleCourtesyAccess(button, donorId);
            } else if (action === 'refresh') {
              requiresReload = false;
              const response = await api(`/api/admin/subscribers/${donorId}/refresh`, {
                method: 'POST',
              });
              if (response && response.donor) {
                const donors = Array.isArray(state.donors) ? [...state.donors] : [];
                const index = donors.findIndex(item => String(item.id) === String(response.donor.id));
                if (index !== -1) {
                  donors[index] = { ...donors[index], ...response.donor };
                }
                state.donors = donors;
              } else {
                requiresReload = true;
              }
              const successMessage = (response && response.message) || 'PayPal subscription refreshed.';
              showDashboardToast(successMessage, 'success');
            } else if (action === 'extend-trial') {
              const days = promptTrialExtensionDays();
              if (days === null) {
                button.disabled = false;
                return;
              }
              requiresReload = false;
              const response = await api(
                `/api/admin/subscribers/${donorId}/extend-trial`,
                {
                  method: 'POST',
                  body: { days },
                }
              );
              if (response && response.plex) {
                state.plex = response.plex;
              }
              if (!mergeDonorIntoState(response && response.donor)) {
                requiresReload = true;
              }
              const successMessage =
                (response && response.message) || 'Trial extended successfully.';
              showDashboardToast(successMessage, 'success');
            } else if (action === 'resend') {
              const response = await api(`/api/admin/subscribers/${donorId}/email`, {
                method: 'POST',
              });
              const successMessage = (response && response.message) || 'Invite email resent.';
              showDashboardToast(successMessage, 'success');
            } else if (action === 'setup-email') {
              const response = await api(
                `/api/admin/subscribers/${donorId}/setup-email`,
                { method: 'POST' }
              );
              const successMessage =
                (response && response.message) || 'Setup email sent successfully.';
              showDashboardToast(successMessage, 'success');
            } else if (action === 'revoke') {
              const creator = getInviteCreatorDetails(
                button.dataset.inviteCreator || 'unknown'
              );
              if (!(await showConfirmModal(`Revoke ${serverName()} invite`, `${creator.label}. Revoke this ${serverName()} invite? The recipient will lose access to that invite URL.`))) {
                button.disabled = false;
                return;
              }
              requiresReload = false;
              const response = await api(`/api/admin/subscribers/${donorId}/revoke`, {
                method: 'POST',
              });
              if (response && response.donor) {
                const donors = Array.isArray(state.donors) ? [...state.donors] : [];
                const index = donors.findIndex(item => String(item.id) === String(response.donor.id));
                if (index !== -1) {
                  donors[index] = { ...donors[index], ...response.donor };
                }
                state.donors = donors;
              } else {
                requiresReload = true;
              }
              const successMessage = (response && response.message) || 'Invite revoked successfully.';
              if (response && response.unfriendError) {
                showDashboardToast(successMessage, 'error', 10000);
              } else {
                showDashboardToast(successMessage, 'success');
              }
            } else if (action === 'revoke-plex') {
              if (!(await showConfirmModal(`Revoke ${serverName()} access`, `This will remove the subscriber's access to your ${serverName()} server. They will need a new invite to regain access.`))) {
                button.disabled = false;
                return;
              }
              requiresReload = false;
              const response = await api(`/api/admin/subscribers/${donorId}/revoke-plex`, {
                method: 'POST',
              });
              if (response && response.plex) {
                state.plex = response.plex;
              }
              if (response && response.donor) {
                const donors = Array.isArray(state.donors) ? [...state.donors] : [];
                const index = donors.findIndex(item => String(item.id) === String(response.donor.id));
                if (index !== -1) {
                  donors[index] = { ...donors[index], ...response.donor };
                }
                state.donors = donors;
              } else {
                requiresReload = true;
              }
              const successMessage = (response && response.message) || `${serverName()} access revoked successfully.`;
              // The member is still a Plex friend: keep the notice up long
              // enough to act on.
              if (response && response.unfriendError) {
                showDashboardToast(successMessage, 'error', 10000);
              } else {
                showDashboardToast(successMessage, 'success');
              }
            } else if (action === 'remove') {
              if (!(await showConfirmModal('Remove subscriber', `Remove this subscriber and related local records? Their ${serverName()} access will remain active. Use “Revoke ${serverName()} access” separately if needed. This action cannot be undone.`))) {
                button.disabled = false;
                return;
              }
              const response = await api(
                `/api/admin/subscribers/${donorId}`,
                { method: 'DELETE' }
              );
              const donors = Array.isArray(state.donors) ? [...state.donors] : [];
              state.donors = donors.filter(item => String(item.id) !== String(donorId));
              selectedDonorId = null;
              showDashboardToast(
                (response && response.message) ||
                  `Subscriber removed. ${serverName()} access was preserved.`,
                'success'
              );
              renderSubscribers();
              return;
            }

            if (requiresReload) {
              await loadDashboardData();
            }
            renderSubscribers();
          } catch (err) {
            showDashboardToast(err.message || 'An error occurred', 'error');
            button.disabled = false;
          } finally {
            if (!requiresReload) {
              button.disabled = false;
            }
          }
        });
      }

      if (donorDetailClose) {
        donorDetailClose.addEventListener('click', () => closeDonorDetailModal());
      }
      if (donorDetailBackdrop) {
        donorDetailBackdrop.addEventListener('click', () => closeDonorDetailModal());
      }
      if (donorDetailModal) {
        donorDetailModal.addEventListener('keydown', (event) => {
          if (detailDesktop.matches) {
            if (event.key === 'Escape') {
              event.preventDefault();
              closeDonorDetailModal();
            }
            return;
          }
          if (
            window.MemberHubA11y &&
            typeof window.MemberHubA11y.handleDialogKeydown === 'function'
          ) {
            window.MemberHubA11y.handleDialogKeydown(
              event,
              donorDetailModal,
              closeDonorDetailModal
            );
          } else if (event.key === 'Escape') {
            closeDonorDetailModal();
          }
        });
      }

      if (systemHealthToggle && systemHealthDetails) {
        systemHealthToggle.addEventListener('click', () => {
          systemHealthDisclosure.userSet = true;
          setSystemHealthExpanded(!systemHealthDisclosure.expanded);
        });
        setSystemHealthExpanded(systemHealthDisclosure.expanded);
      }

      checkSession();

      // Initialize Lucide icons on page load
      if (typeof lucide !== 'undefined') {
        lucide.createIcons();
      }
