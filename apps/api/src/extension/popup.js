const NOT_DETECTED = "We couldn't confidently identify this field from the visible profile. You may enter it manually.";

const ANGLES = [
  "Partnership",
  "Sales introduction",
  "Demo invitation",
  "Investor / founder connect",
  "Hiring / recruitment",
  "Vendor/service pitch",
  "Event invite",
  "Follow-up",
  "Custom"
];

const NEEDS = ["Unknown", "Low", "Medium", "High"];
const TIMINGS = ["Now", "Later", "Unknown"];
const STATUSES = ["Captured", "To Review", "Ready for Outreach", "Contacted", "Follow-up Needed", "Not Relevant"];

const els = {
  tabs: Array.from(document.querySelectorAll(".tab")),
  panels: Array.from(document.querySelectorAll(".tab-panel")),
  captureProfile: document.getElementById("captureProfile"),
  retryCapture: document.getElementById("retryCapture"),
  copyCapture: document.getElementById("copyCapture"),
  deepCaptureDebug: document.getElementById("deepCaptureDebug"),
  generateDraft: document.getElementById("generateDraft"),
  copyDraft: document.getElementById("copyDraft"),
  saveLead: document.getElementById("saveLead"),
  markLinkedInDone: document.getElementById("markLinkedInDone"),
  openLead: document.getElementById("openLead"),
  sequencePicker: document.getElementById("sequencePicker"),
  sequenceSelect: document.getElementById("sequenceSelect"),
  addToSequence: document.getElementById("addToSequence"),
  dueTab: document.getElementById("dueTab"),
  dueSteps: document.getElementById("dueSteps"),
  dueStepsHint: document.getElementById("dueStepsHint"),
  queueSummary: document.getElementById("queueSummary"),
  recentWrap: document.getElementById("recentWrap"),
  recentSummary: document.getElementById("recentSummary"),
  recentContacts: document.getElementById("recentContacts"),
  weeklyCapWrap: document.getElementById("weeklyCapWrap"),
  weeklyCap: document.getElementById("weeklyCap"),
  refreshDueSteps: document.getElementById("refreshDueSteps"),
  connectionStatus: document.getElementById("connectionStatus"),
  connectionDetail: document.getElementById("connectionDetail"),
  connectWorkspace: document.getElementById("connectWorkspace"),
  checkConnection: document.getElementById("checkConnection"),
  clearLocalData: document.getElementById("clearLocalData"),
  activityLog: document.getElementById("activityLog"),
  statusMsg: document.getElementById("statusMsg"),
  syncBadge: document.getElementById("syncBadge"),
  saveBadge: document.getElementById("saveBadge"),
  angleOptions: document.getElementById("angleOptions"),
  defaultAngle: document.getElementById("defaultAngle"),
  customAngleWrap: document.getElementById("customAngleWrap"),
  customAngle: document.getElementById("customAngle"),
  customCtaWrap: document.getElementById("customCtaWrap"),
  needOptions: document.getElementById("needOptions"),
  timingOptions: document.getElementById("timingOptions"),
  statusOptions: document.getElementById("statusOptions"),
  fitScoreValue: document.getElementById("fitScoreValue")
};

const fields = {
  captureName: document.getElementById("captureName"),
  captureUrl: document.getElementById("captureUrl"),
  captureHeadline: document.getElementById("captureHeadline"),
  captureCompany: document.getElementById("captureCompany"),
  captureRole: document.getElementById("captureRole"),
  captureLocation: document.getElementById("captureLocation"),
  captureHint: document.getElementById("captureHint"),
  captureSources: document.getElementById("captureSources"),
  deepDebugPanel: document.getElementById("deepDebugPanel"),
  noteCompany: document.getElementById("noteCompany"),
  noteRole: document.getElementById("noteRole"),
  noteLocation: document.getElementById("noteLocation"),
  noteIndustry: document.getElementById("noteIndustry"),
  noteNotes: document.getElementById("noteNotes"),
  notePriority: document.getElementById("notePriority"),
  noteLeadType: document.getElementById("noteLeadType"),
  draftTone: document.getElementById("draftTone"),
  draftChannel: document.getElementById("draftChannel"),
  draftCta: document.getElementById("draftCta"),
  customCta: document.getElementById("customCta"),
  messageDraft: document.getElementById("messageDraft"),
  fitScore: document.getElementById("fitScore"),
  workspaceUrl: document.getElementById("workspaceUrl"),
  syncToken: document.getElementById("syncToken"),
  defaultTone: document.getElementById("defaultTone")
};

let state = {};
let sequencesLoaded = false;

init();

function init() {
  renderStaticOptions();
  bindEvents();
  loadState().then(checkConnection).then(loadDueSteps);
}

function bindEvents() {
  els.tabs.forEach((tab) => tab.addEventListener("click", () => showTab(tab.dataset.tab)));
  els.captureProfile.addEventListener("click", captureProfile);
  els.retryCapture.addEventListener("click", captureProfile);
  els.copyCapture.addEventListener("click", copyCapture);
  els.deepCaptureDebug.addEventListener("click", showDeepCaptureDebug);
  els.generateDraft.addEventListener("click", generateDraft);
  els.copyDraft.addEventListener("click", copyDraft);
  els.saveLead.addEventListener("click", saveLead);
  els.markLinkedInDone.addEventListener("click", markLinkedInDone);
  els.openLead.addEventListener("click", openLeadInWorkspace);
  els.addToSequence.addEventListener("click", addToSequence);
  els.connectWorkspace.addEventListener("click", openConnectPage);
  els.checkConnection.addEventListener("click", checkConnection);
  els.refreshDueSteps.addEventListener("click", loadDueSteps);
  els.weeklyCap.addEventListener("change", saveWeeklyCap);
  els.clearLocalData.addEventListener("click", clearLocalData);

  Object.values(fields).forEach((field) => {
    if (!field) return;
    field.addEventListener("input", onFieldChange);
    field.addEventListener("change", onFieldChange);
  });
}

async function loadState() {
  const response = await chrome.runtime.sendMessage({ type: "CMF_GET_V1_STATE" });
  state = normalizeState(response || {});
  renderAll();
}

function normalizeState(raw) {
  return {
    latestCapture: raw.latestCapture || null,
    leadNotes: {
      company: "",
      role: "",
      location: "",
      industry: "",
      notes: "",
      priority: "Medium",
      leadType: "Founder",
      ...(raw.leadNotes || {})
    },
    outreachAngle: raw.outreachAngle || "Sales introduction",
    customAngle: raw.customAngle || "",
    draft: {
      tone: "Friendly",
      channel: "LinkedIn DM",
      cta: "Reply if relevant",
      customCta: "",
      message: "",
      ...(raw.draft || {})
    },
    qualification: {
      fitScore: 3,
      need: "Unknown",
      timing: "Unknown",
      status: "Captured",
      ...(raw.qualification || {})
    },
    settings: {
      workspaceUrl: "",
      syncToken: "",
      syncTokenExpiresAt: "",
      team: null,
      needsReconnect: false,
      defaultTone: "Friendly",
      defaultOutreachAngle: "Sales introduction",
      ...(raw.settings || {})
    },
    savedLead: raw.savedLead || null,
    activityLog: raw.activityLog || []
  };
}

function renderAll() {
  renderCapture();
  renderNotes();
  renderChipGroup(els.angleOptions, ANGLES, state.outreachAngle || "Sales introduction", updateAngle);
  els.customAngleWrap.classList.toggle("hidden", state.outreachAngle !== "Custom");
  els.customAngle.value = state.customAngle || "";
  renderDraft();
  renderQualification();
  renderSettings();
  renderActivity(state.activityLog);
  renderBadges();
}

function renderCapture() {
  const profile = state.latestCapture || {};
  const hasMissingOptional = !profile.headline || !(profile.currentCompany || profile.companyName || profile.company) || !profile.location;
  const manualCompany = state.leadNotes.company;
  const manualRole = state.leadNotes.role;
  const manualLocation = state.leadNotes.location;
  renderCaptureField(fields.captureName, profile.name || "Not captured yet.", profile.debug?.fieldMeta?.name, !profile.name);
  renderCaptureField(fields.captureUrl, profile.profileUrl || "Not captured yet.", profile.debug?.fieldMeta?.profileUrl, !profile.profileUrl);
  renderCaptureField(fields.captureHeadline, manualRole || profile.headline || NOT_DETECTED, manualRole ? userAddedMeta() : profile.debug?.fieldMeta?.headline, !manualRole && !profile.headline);
  renderCaptureField(fields.captureCompany, manualCompany || profile.currentCompany || profile.companyName || profile.company || NOT_DETECTED, manualCompany ? userAddedMeta() : profile.debug?.fieldMeta?.currentCompany, !manualCompany && !(profile.currentCompany || profile.companyName || profile.company));
  renderCaptureField(fields.captureRole, manualRole || profile.currentRole || NOT_DETECTED, manualRole ? userAddedMeta() : profile.debug?.fieldMeta?.currentRole, !manualRole && !profile.currentRole);
  renderCaptureField(fields.captureLocation, manualLocation || profile.location || NOT_DETECTED, manualLocation ? userAddedMeta() : profile.debug?.fieldMeta?.location, !manualLocation && !profile.location);
  fields.captureHint.classList.toggle("hidden", !profile.name || !hasMissingOptional);
  renderCaptureSources(profile.debug?.fieldMeta || {});
}

function renderCaptureSources(fieldMeta) {
  fields.captureSources.innerHTML = "";
  const rows = [
    ["Name", "name"],
    ["Profile URL", "profileUrl"],
    ["Headline", "headline"],
    ["Company", "currentCompany"],
    ["Current Role", "currentRole"],
    ["Location", "location"]
  ];

  rows.forEach(([label, key]) => {
    const meta = fieldMeta[key] || { value: NOT_DETECTED, source: "fallback", confidence: "low" };
    const item = document.createElement("div");
    item.className = "source-item";
    const labelEl = document.createElement("strong");
    labelEl.textContent = label;
    const valueEl = document.createElement("span");
    valueEl.textContent = meta.value || NOT_DETECTED;
    const winnerEl = document.createElement("small");
    winnerEl.textContent = `Winner: ${formatSource(meta.source)} - Confidence: ${formatConfidencePercent(meta.confidence)}`;
    item.append(labelEl, valueEl, winnerEl);
    fields.captureSources.appendChild(item);
  });
}

function renderNotes() {
  fields.noteCompany.value = state.leadNotes.company || "";
  fields.noteRole.value = state.leadNotes.role || "";
  fields.noteLocation.value = state.leadNotes.location || "";
  fields.noteIndustry.value = state.leadNotes.industry || "";
  fields.noteNotes.value = state.leadNotes.notes || "";
  fields.notePriority.value = state.leadNotes.priority || "Medium";
  fields.noteLeadType.value = state.leadNotes.leadType || "Founder";
}

function renderDraft() {
  fields.draftTone.value = state.draft.tone || state.settings.defaultTone || "Friendly";
  fields.draftChannel.value = state.draft.channel || "LinkedIn DM";
  fields.draftCta.value = state.draft.cta || "Reply if relevant";
  fields.customCta.value = state.draft.customCta || "";
  fields.messageDraft.value = state.draft.message || "";
  els.customCtaWrap.classList.toggle("hidden", fields.draftCta.value !== "Custom CTA");
}

function renderQualification() {
  fields.fitScore.value = state.qualification.fitScore || 3;
  els.fitScoreValue.textContent = fields.fitScore.value;
  renderChipGroup(els.needOptions, NEEDS, state.qualification.need, (value) => updateQualification({ need: value }));
  renderChipGroup(els.timingOptions, TIMINGS, state.qualification.timing, (value) => updateQualification({ timing: value }));
  renderChipGroup(els.statusOptions, STATUSES, state.qualification.status, (value) => updateQualification({ status: value }));
}

function renderSettings() {
  fields.workspaceUrl.value = state.settings.workspaceUrl || "";
  fields.syncToken.value = state.settings.syncToken || "";
  fields.defaultTone.value = state.settings.defaultTone || "Friendly";
  els.defaultAngle.value = state.settings.defaultOutreachAngle || "Sales introduction";
  renderConnection();
}

const RECONNECT_WITHIN_MS = 3 * 24 * 60 * 60 * 1000;

// Which team the saved sync token is for and when it runs out. The button says Reconnect when the
// workspace refused the token or it is about to expire.
function renderConnection() {
  const { syncToken, syncTokenExpiresAt, team, needsReconnect, workspaceUrl } = state.settings;
  const connected = Boolean(workspaceUrl && syncToken);
  const expiresAt = syncTokenExpiresAt ? new Date(syncTokenExpiresAt) : null;
  const expiresInMs = expiresAt ? expiresAt.getTime() - Date.now() : Infinity;
  const reconnect = connected && (needsReconnect || expiresInMs < RECONNECT_WITHIN_MS);
  els.connectWorkspace.textContent = reconnect ? "Reconnect to CraftMyFunnel" : "Connect to CraftMyFunnel";

  if (!connected) {
    els.connectionDetail.textContent = "Not connected yet. Click Connect, sign in to CraftMyFunnel and approve.";
  } else if (needsReconnect) {
    els.connectionDetail.textContent = "CraftMyFunnel no longer accepts this connection. Click Reconnect.";
  } else if (expiresInMs <= 0) {
    els.connectionDetail.textContent = `The connection expired on ${formatDate(expiresAt)}. Click Reconnect.`;
  } else {
    const teamText = team?.name ? `Connected to the team "${team.name}".` : "Connected.";
    els.connectionDetail.textContent = expiresAt ? `${teamText} Valid until ${formatDate(expiresAt)}.` : teamText;
  }
}

// Opens the CraftMyFunnel page that signs in and hands this extension a sync token.
function openConnectPage() {
  const base = String(state.settings.workspaceUrl || "https://app.craftmyfunnel.live")
    .trim()
    .replace(/\/+$/, "")
    .replace(/^https:\/\/(www\.)?craftmyfunnel\.live$/i, "https://app.craftmyfunnel.live");
  chrome.tabs.create({ url: `${base}/extension/connect?ext=${encodeURIComponent(chrome.runtime.id)}` });
}

function renderBadges() {
  const savedStatus = state.savedLead?.status;
  const connected = Boolean(state.settings?.workspaceUrl && state.settings?.syncToken);
  const pendingText = connected ? "Pending Sync" : "Sends when connected";
  const text = savedStatus === "synced" ? "Synced" : savedStatus === "pending_sync" ? pendingText : "Local only";
  els.syncBadge.textContent = text;
  els.saveBadge.textContent = text;
  els.syncBadge.className = savedStatus === "synced" ? "badge accent" : "badge muted";
  els.saveBadge.className = savedStatus === "synced" ? "badge accent" : "badge muted";
  els.openLead.classList.toggle("hidden", !(state.savedLead?.leadId && state.settings?.workspaceUrl));
  const canChooseSequence = Boolean(state.savedLead?.leadId && connected);
  els.sequencePicker.classList.toggle("hidden", !canChooseSequence);
  if (canChooseSequence && !sequencesLoaded) {
    sequencesLoaded = true;
    loadSequences();
  }
}

function renderStaticOptions() {
  els.defaultAngle.innerHTML = "";
  ANGLES.forEach((angle) => {
    const option = document.createElement("option");
    option.value = angle;
    option.textContent = angle;
    els.defaultAngle.appendChild(option);
  });
  renderChipGroup(els.angleOptions, ANGLES, state.outreachAngle || "Sales introduction", updateAngle);
}

function renderChipGroup(root, values, activeValue, onClick) {
  root.innerHTML = "";
  values.forEach((value) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `chip${value === activeValue ? " active" : ""}`;
    button.textContent = value;
    button.addEventListener("click", () => onClick(value));
    root.appendChild(button);
  });
}

function renderActivity(items = []) {
  els.activityLog.innerHTML = "";
  if (!items.length) {
    const li = document.createElement("li");
    li.textContent = "No recent activity.";
    els.activityLog.appendChild(li);
    return;
  }
  items.slice(0, 5).forEach((item) => {
    const li = document.createElement("li");
    li.textContent = `${formatTime(item.at)} ${item.message}`;
    els.activityLog.appendChild(li);
  });
}

async function captureProfile() {
  setBusy(els.captureProfile, true, "Capturing...");
  setStatus("Looking for visible LinkedIn profile details.", "");
  const tab = await getActiveTab();

  if (!cmfIsLinkedInProfileUrl(tab?.url)) {
    setBusy(els.captureProfile, false);
    setStatus("Open a LinkedIn profile page to capture a lead.", "error");
    return;
  }

  chrome.tabs.sendMessage(tab.id, { type: "CMF_CAPTURE_VISIBLE_PROFILE" }, async (response) => {
    setBusy(els.captureProfile, false);
    if (chrome.runtime.lastError) {
      setStatus("Refresh the LinkedIn profile page and try again.", "error");
      return;
    }
    if (!response?.ok) {
      setStatus(response?.error || "Could not capture visible profile.", "error");
      return;
    }
    await loadState();
    setStatus("Captured profile. Add notes or generate a draft.", "success");
  });
}

async function copyCapture() {
  if (!state.latestCapture) {
    setStatus("Capture a profile first.", "error");
    return;
  }
  await navigator.clipboard.writeText(JSON.stringify(buildLeadPayload(), null, 2));
  await addLocalActivity("Copied capture");
  setStatus("Capture copied.", "success");
}

async function showDeepCaptureDebug() {
  const tab = await getActiveTab();
  if (!cmfIsLinkedInProfileUrl(tab?.url)) {
    setStatus("Open a LinkedIn profile page to inspect capture debug.", "error");
    return;
  }

  chrome.tabs.sendMessage(tab.id, { type: "CMF_DEEP_CAPTURE_DEBUG" }, (response) => {
    if (chrome.runtime.lastError || !response?.ok) {
      setStatus(response?.error || "Refresh the LinkedIn profile page and try again.", "error");
      return;
    }
    const debug = response.debug || {};
    fields.deepDebugPanel.textContent = JSON.stringify({
      documentTitle: debug.title || "",
      ogTitle: debug.ogTitle || "",
      ogDescription: debug.ogDescription || "",
      metaDescription: debug.metaDescription || "",
      jsonLdPerson: debug.jsonLdPerson || null,
      winners: debug.winners || {},
      detectedSources: debug.layers || {},
      topViewportLines: (debug.topViewportLines || []).map((line) => line.text || line)
    }, null, 2);
    fields.deepDebugPanel.classList.remove("hidden");
    setStatus("Deep capture debug loaded. No cookies or tokens are included.", "success");
  });
}

async function generateDraft() {
  const draft = createDraftMessage();
  fields.messageDraft.value = draft;
  state.draft.message = draft;
  await persistState({ draft: readDraft() });
  await addLocalActivity("Draft created");
  showTab("draft");
  setStatus("Draft created. Nothing is sent automatically.", "success");
}

async function copyDraft() {
  const draft = fields.messageDraft.value.trim();
  if (!draft) {
    setStatus("Generate or write a draft first.", "error");
    return;
  }
  await navigator.clipboard.writeText(draft);
  await addLocalActivity("Copied message");
  setStatus("Draft copied.", "success");
}

async function saveLead() {
  const payload = buildLeadPayload();
  if (!payload.name || !payload.profileUrl) {
    setStatus("Capture a LinkedIn profile before saving.", "error");
    return;
  }
  setBusy(els.saveLead, true, "Saving...");
  await persistState(readStatePatch());
  const response = await chrome.runtime.sendMessage({ type: "CMF_SAVE_PREPARED_LEAD", payload });
  setBusy(els.saveLead, false);
  await loadState();
  setStatus(response?.message || "Saved locally. Connect CraftMyFunnel workspace to sync.", response?.synced ? "success" : "");
}

async function markLinkedInDone() {
  const leadId = state.savedLead?.leadId;
  if (!leadId) {
    setStatus("Sync the lead before marking LinkedIn outreach done.", "error");
    return;
  }
  setBusy(els.markLinkedInDone, true, "Marking...");
  const response = await chrome.runtime.sendMessage({
    type: "CMF_MARK_LINKEDIN_OUTREACH_DONE",
    leadId,
    notes: fields.messageDraft.value.trim()
  });
  setBusy(els.markLinkedInDone, false);
  await loadState();
  setStatus(response?.ok ? "LinkedIn outreach marked as done." : response?.error || "Could not update LinkedIn status.", response?.ok ? "success" : "error");
}

// Shows which CraftMyFunnel team and account the sync token belongs to, so it can be checked
// against the team shown next to the token on the setup page.
async function checkConnection() {
  await persistState(readStatePatch());
  els.connectionStatus.textContent = "Checking...";
  const response = await chrome.runtime.sendMessage({ type: "CMF_CHECK_CONNECTION" });
  await refreshConnection();
  if (!response?.ok) {
    els.connectionStatus.textContent = response?.error || "Not connected.";
    return;
  }
  els.connectionStatus.textContent = response.team?.name
    ? `Connected. Leads are saved to the team "${response.team.name}" as ${response.user?.email || "your account"}.`
    : `Connected as ${response.user?.email || "your account"}, but this token isn't tied to one team. Click Connect to CraftMyFunnel to link it to a team.`;
}

// The check may have found that the workspace no longer accepts the token.
async function refreshConnection() {
  const fresh = normalizeState((await chrome.runtime.sendMessage({ type: "CMF_GET_V1_STATE" })) || {});
  state.settings = fresh.settings;
  renderConnection();
}

async function loadSequences() {
  const response = await chrome.runtime.sendMessage({ type: "CMF_LIST_SEQUENCES" });
  const sequences = response?.ok ? response.sequences || [] : [];
  els.sequenceSelect.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = response?.ok
    ? (sequences.length ? "Choose a sequence" : "No active sequences in CraftMyFunnel")
    : "Couldn't load sequences";
  els.sequenceSelect.append(placeholder);
  for (const sequence of sequences) {
    const option = document.createElement("option");
    option.value = sequence.id;
    option.textContent = sequence.name;
    els.sequenceSelect.append(option);
  }
  els.addToSequence.disabled = sequences.length === 0;
  // Try again next time the card renders if loading failed.
  if (!response?.ok) sequencesLoaded = false;
}

async function addToSequence() {
  const leadId = state.savedLead?.leadId;
  const sequenceId = els.sequenceSelect.value;
  if (!leadId || !sequenceId) {
    setStatus("Choose a sequence first.", "error");
    return;
  }
  setBusy(els.addToSequence, true, "Adding...");
  const response = await chrome.runtime.sendMessage({ type: "CMF_ADD_TO_SEQUENCE", leadId, sequenceId });
  setBusy(els.addToSequence, false);
  await loadState();
  setStatus(response?.ok ? response.message : response?.error || "Could not add the lead to the sequence.", response?.ok ? "success" : "error");
}

// LinkedIn sequence steps waiting on this person. A step for the profile in the current tab is
// listed first, and the popup opens on this list when there is one.
async function loadDueSteps() {
  const response = await chrome.runtime.sendMessage({ type: "CMF_LIST_DUE_STEPS" });
  let steps = response?.ok ? response.steps || [] : [];
  // A fresh draft written earlier stands in for the saved text until the step is done.
  const drafts = await storedDrafts();
  // Drop drafts of steps no longer due, so no message text stays behind. Steps held by the weekly limit are still
  // due, and nothing is dropped when the list couldn't be loaded or is cut short.
  if (response?.ok && !response.queue?.truncated) {
    const due = new Set([...steps.map((step) => step.runId), ...(response.queue?.heldRunIds || [])]);
    const stale = Object.keys(drafts).filter((runId) => !due.has(runId));
    stale.forEach((runId) => delete drafts[runId]);
    if (stale.length) await chrome.storage?.local.set({ cmfStepDrafts: drafts });
  }
  steps = steps.map((step) => (drafts[step.runId] ? { ...step, message: drafts[step.runId], missingFields: placeholdersIn(drafts[step.runId]) } : step));
  renderQueue(response?.ok ? response.queue : null);
  const contacted = response?.ok ? response.recent || [] : [];
  // A step card for someone with an unaccepted invitation offers Accepted too.
  const acceptable = new Set(contacted.filter((contact) => contact.canAccept).map((contact) => contact.leadId));
  steps = steps.map((step) => (acceptable.has(step.leadId) ? { ...step, canAccept: true } : step));
  const tab = await getActiveTab();
  const here = cmfLinkedInHandle(tab?.url);
  const isHere = (step) => Boolean(here) && cmfLinkedInHandle(step.profileUrl) === here;
  steps.sort((a, b) => Number(isHere(b)) - Number(isHere(a)));

  els.dueTab.textContent = steps.length ? `Due (${steps.length})` : "Due";
  els.dueStepsHint.textContent = response?.ok ? "No LinkedIn steps are waiting on you." : response?.error || "Couldn't load your due steps.";
  els.dueStepsHint.classList.toggle("hidden", steps.length > 0);
  els.dueSteps.replaceChildren(...steps.map((step) => renderDueStep(step, isHere(step), tab)));
  // People with a step card above already have these buttons there.
  const carded = new Set(steps.map((step) => step.leadId));
  const recent = contacted.filter((contact) => !carded.has(contact.leadId));
  recent.sort((a, b) => Number(isHere(b)) - Number(isHere(a)));
  els.recentWrap.classList.toggle("hidden", !recent.length);
  els.recentSummary.textContent = `Recently contacted (${recent.length})`;
  els.recentContacts.replaceChildren(...recent.map((contact) => renderRecent(contact, isHere(contact))));
  if (recent.some(isHere)) els.recentWrap.open = true;
  if (steps.some(isHere) || recent.some(isHere)) showTab("due");
}

function renderRecent(contact, onThisProfile) {
  const item = document.createElement("li");
  const name = document.createElement("strong");
  name.textContent = contact.name || contact.profileUrl;
  const detail = document.createElement("small");
  const sent = `${{ invite: "Invited", message: "Messaged" }[contact.kind] || "Contacted"} ${new Date(contact.contactedAt).toLocaleDateString()}`;
  detail.textContent = [sent, contact.company].filter(Boolean).join(" - ");
  const actions = document.createElement("div");
  actions.className = "actions two";
  // The stored address is free text, so only a LinkedIn profile is ever opened.
  if (!onThisProfile && cmfIsLinkedInProfileUrl(contact.profileUrl)) actions.append(dueButton("Open profile", () => chrome.tabs.create({ url: contact.profileUrl })));
  if (contact.canAccept) actions.append(dueButton("Accepted", (button) => recordEvent(contact, "accepted", button, "Marked as connected.")));
  actions.append(dueButton("They replied", (button) => recordEvent(contact, "replied", button, "Reply recorded. Their sequences are stopped.")));
  actions.append(stopButton(contact));
  item.append(name, detail, actions);
  return item;
}

// Two clicks: this marks the person do not contact everywhere.
function stopButton(person) {
  return dueButton("Asked me to stop", (button) => {
    if (button.dataset.confirm) return recordEvent(person, "stop", button, "Marked do not contact.");
    button.dataset.confirm = "yes";
    button.textContent = "Confirm: do not contact";
  });
}

async function storedDrafts() {
  const stored = await chrome.storage?.local.get("cmfStepDrafts");
  return stored?.cmfStepDrafts || {};
}

// Keeps a fresh draft, or forgets it when there is none; opening a profile closes this popup.
async function keepDraft(runId, message) {
  const drafts = await storedDrafts();
  if (message) drafts[runId] = message;
  else delete drafts[runId];
  await chrome.storage?.local.set({ cmfStepDrafts: drafts });
}

function placeholdersIn(text) {
  return (text.match(/\{\{[^{}]*\}\}/g) || []).map((token) => token.slice(2, -2).trim());
}

function renderQueue(queue) {
  els.weeklyCapWrap.classList.toggle("hidden", !queue);
  if (!queue) {
    els.queueSummary.textContent = "";
    return;
  }
  const line = (label, counts) => `${label}: ${counts?.invites || 0} invitations, ${counts?.accepted || 0} accepted, ${counts?.replies || 0} replies`;
  const held = queue.heldBack ? ` ${queue.heldBack} more invitations are held for later.` : "";
  els.queueSummary.textContent = `${line("Last 7 days", queue.week)}. ${line("Last 30 days", queue.month)}.${held}`;
  els.weeklyCap.value = String(queue.weeklyInviteCap);
}

async function saveWeeklyCap() {
  const response = await chrome.runtime.sendMessage({ type: "CMF_SET_WEEKLY_CAP", weeklyInviteCap: Number(els.weeklyCap.value) });
  if (!response?.ok) {
    setStatus(response?.error || "Could not save the limit.", "error");
    return;
  }
  await loadDueSteps();
  setStatus("Weekly invitation limit saved.", "success");
}

// Logs what happened on LinkedIn for this person, then reloads the list.
async function recordEvent(step, event, button, done) {
  setBusy(button, true, "Saving...");
  const response = await chrome.runtime.sendMessage({ type: "CMF_LINKEDIN_EVENT", leadId: step.leadId, event });
  if (!response?.ok) {
    setBusy(button, false);
    setStatus(response?.error || "Could not save that.", "error");
    return;
  }
  await loadDueSteps();
  setStatus(done, "success");
}

function renderDueStep(step, onThisProfile, tab) {
  const item = document.createElement("li");
  const name = document.createElement("strong");
  name.textContent = step.name || step.profileUrl;
  const detail = document.createElement("small");
  detail.textContent = [step.action, step.company, step.sequence].filter(Boolean).join(" - ");
  item.append(name, detail);

  if (step.message) {
    const message = document.createElement("p");
    message.className = "due-message";
    message.textContent = step.message;
    item.append(message);
  }

  if (step.missingFields?.length) {
    const warning = document.createElement("small");
    warning.textContent = `No value for ${step.missingFields.join(", ")}. Edit the {{...}} text before you send.`;
    item.append(warning);
  }

  if (step.invitedAt) {
    const waiting = document.createElement("small");
    waiting.textContent = `Invitation sent ${new Date(step.invitedAt).toLocaleDateString()}. Send this only once they have accepted.`;
    item.append(waiting);
  }

  const actions = document.createElement("div");
  actions.className = "actions two";
  if (!onThisProfile) actions.append(dueButton(step.message ? "Open + copy" : "Open profile", () => openStepProfile(step)));
  if (onThisProfile && step.message) actions.append(dueButton("Put in message box", () => putInMessageBox(step, tab)));
  if (step.message) actions.append(dueButton("Copy message", () => copyStepMessage(step)));
  if (step.canDraft) actions.append(dueButton("Write a fresh draft", (button) => draftStepMessage(step, item, onThisProfile, tab, button)));
  actions.append(dueButton("Mark done", (button) => markStepDone(step, button)));
  if (step.invitedAt || step.canAccept) actions.append(dueButton("Accepted", (button) => recordEvent(step, "accepted", button, "Marked as connected.")));
  actions.append(dueButton("They replied", (button) => recordEvent(step, "replied", button, "Reply recorded. Their sequences are stopped.")));
  actions.append(stopButton(step));
  item.append(actions);
  return item;
}

function dueButton(label, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "secondary";
  button.textContent = label;
  button.addEventListener("click", () => onClick(button));
  return button;
}

// Copies the message, leaves it for the profile page to show, and opens the profile. Copying comes
// first: opening the tab closes this popup.
async function openStepProfile(step) {
  if (!cmfIsLinkedInProfileUrl(step.profileUrl)) {
    setStatus("This step has no LinkedIn profile address.", "error");
    return;
  }
  if (step.message) {
    await navigator.clipboard.writeText(step.message).catch(() => {});
    await chrome.storage?.local.set({
      cmfPendingDraft: { handle: cmfLinkedInHandle(step.profileUrl), name: step.name, message: step.message, expiresAt: Date.now() + 2 * 60 * 1000 }
    });
  }
  chrome.tabs.create({ url: step.profileUrl });
}

async function copyStepMessage(step) {
  await navigator.clipboard.writeText(step.message);
  setStatus("Message copied.", "success");
}

// Hands the draft to the profile page. It goes into LinkedIn's message box if that is open and
// empty; otherwise the page shows it and places it once the person opens the box.
function putInMessageBox(step, tab) {
  chrome.tabs.sendMessage(tab.id, { type: "CMF_SHOW_DRAFT", name: step.name, message: step.message }, (response) => {
    if (chrome.runtime.lastError) {
      setStatus("Refresh the LinkedIn profile page and try again.", "error");
      return;
    }
    if (!response?.ok) {
      setStatus(response?.error || "Could not show the draft.", "error");
      return;
    }
    setStatus(
      response.inserted
        ? "Draft placed in the message box. Review it and press Send yourself."
        : "The draft is shown on the page. Click Message on the profile and it goes into the box.",
      "success"
    );
  });
}

// Replaces the message shown for this step (and used by Copy / Put in message box) with a fresh
// draft. The saved step text in the workspace is not changed.
async function draftStepMessage(step, item, onThisProfile, tab, button) {
  setBusy(button, true, "Writing...");
  const response = await chrome.runtime.sendMessage({ type: "CMF_DRAFT_STEP", runId: step.runId });
  if (!response?.ok || !response.message) {
    setBusy(button, false);
    setStatus(response?.error || "Could not write a draft.", "error");
    return;
  }
  await keepDraft(step.runId, response.message);
  // The warnings were about the saved text; only placeholders left in the new draft still need one.
  const missingFields = placeholdersIn(response.message);
  item.replaceWith(renderDueStep({ ...step, message: response.message, missingFields }, onThisProfile, tab));
  setStatus("Fresh draft written. Review it before you send it.", "success");
}

async function markStepDone(step, button) {
  setBusy(button, true, "Marking...");
  const response = await chrome.runtime.sendMessage({ type: "CMF_MARK_STEP_DONE", runId: step.runId });
  if (!response?.ok) {
    setBusy(button, false);
    setStatus(response?.error || "Could not mark the step done.", "error");
    await loadDueSteps();
    return;
  }
  renderActivity(response.activityLog);
  await keepDraft(step.runId, "");
  await loadDueSteps();
  setStatus(response.sequenceResumed ? "Marked done. The sequence moves on to its next step." : "Marked done.", "success");
}

function openLeadInWorkspace() {
  const workspaceUrl = String(state.settings?.workspaceUrl || "").replace(/\/+$/, "");
  const leadId = state.savedLead?.leadId;
  if (!workspaceUrl || !leadId) return;
  window.open(`${workspaceUrl}/leads/${leadId}`, "_blank");
}

async function clearLocalData() {
  const response = await chrome.runtime.sendMessage({ type: "CMF_CLEAR_LOCAL_DATA" });
  state = normalizeState(response || {});
  renderAll();
  setStatus("Local extension data cleared.", "success");
}

function createDraftMessage() {
  const lead = buildLeadPayload();
  const firstName = (lead.name || "there").split(/\s+/)[0];
  const companyPhrase = lead.company ? ` at ${lead.company}` : "";
  const context = lead.headline || lead.userAddedRole || lead.outreachAngle.toLowerCase();
  const cta = lead.qualification?.status === "Follow-up Needed"
    ? "Happy to reconnect if useful."
    : ctaText();

  if (fields.draftChannel.value === "Call note") {
    return `Call note for ${lead.name || "LinkedIn lead"}${companyPhrase}: discuss ${context || "outreach workflow fit"}. ${cta}`;
  }

  if (fields.draftTone.value === "Direct") {
    return `Hi ${firstName}, came across your profile${companyPhrase}. I'm building CraftMyFunnel to help teams manage outreach workflows more intelligently. ${cta}`;
  }

  if (fields.draftTone.value === "Professional") {
    return `Hi ${firstName}, I came across your profile${companyPhrase} and thought CraftMyFunnel may be relevant. It helps teams manage lead and outreach workflow tracking with more structure. ${cta}`;
  }

  if (fields.draftTone.value === "Founder-style") {
    return `Hi ${firstName}, I'm building CraftMyFunnel and your profile stood out${companyPhrase}. We're focused on helping teams prepare and track outreach with clearer human review. ${cta}`;
  }

  return `Hi ${firstName}, came across your profile and thought it may be relevant to connect. I'm building CraftMyFunnel to help teams manage outreach workflows more intelligently. ${cta}`;
}

function ctaText() {
  const selected = fields.draftCta.value;
  if (selected === "Custom CTA") return fields.customCta.value.trim() || "Would be glad to share a quick overview if useful.";
  const map = {
    "Book a call": "Would you be open to a quick call?",
    "Try demo": "Would be happy to share a quick demo if useful.",
    "Reply if relevant": "Would be happy to share a quick overview if useful.",
    "Visit website": "You can also visit the website if this sounds relevant."
  };
  return map[selected] || "Would be happy to share a quick overview if useful.";
}

function buildLeadPayload() {
  const capture = state.latestCapture || {};
  const notes = readLeadNotes();
  const draft = readDraft();
  return {
    source: "linkedin",
    name: capture.name || "",
    profileUrl: capture.profileUrl || "",
    headline: notes.role || capture.headline || "",
    company: notes.company || capture.currentCompany || capture.companyName || capture.company || "",
    location: notes.location || capture.location || "",
    currentRole: notes.role || capture.currentRole || "",
    confidence: capture.confidence || {},
    sources: capture.sources || {},
    userAddedCompany: notes.company,
    userAddedRole: notes.role,
    userAddedLocation: notes.location,
    industry: notes.industry,
    notes: notes.notes,
    priority: notes.priority,
    leadType: notes.leadType,
    outreachAngle: state.outreachAngle === "Custom" ? els.customAngle.value.trim() || state.customAngle || "Custom" : state.outreachAngle,
    messageDraft: draft.message,
    qualification: readQualification(),
    capturedAt: capture.capturedAt || new Date().toISOString()
  };
}

function onFieldChange() {
  els.customCtaWrap.classList.toggle("hidden", fields.draftCta.value !== "Custom CTA");
  els.fitScoreValue.textContent = fields.fitScore.value;
  persistState(readStatePatch());
}

function readStatePatch() {
  return {
    leadNotes: readLeadNotes(),
    draft: readDraft(),
    qualification: readQualification(),
    settings: readSettings(),
    customAngle: els.customAngle.value.trim()
  };
}

function readLeadNotes() {
  return {
    company: fields.noteCompany.value.trim(),
    role: fields.noteRole.value.trim(),
    location: fields.noteLocation.value.trim(),
    industry: fields.noteIndustry.value.trim(),
    notes: fields.noteNotes.value.trim(),
    priority: fields.notePriority.value,
    leadType: fields.noteLeadType.value
  };
}

function readDraft() {
  return {
    tone: fields.draftTone.value,
    channel: fields.draftChannel.value,
    cta: fields.draftCta.value,
    customCta: fields.customCta.value.trim(),
    message: fields.messageDraft.value.trim()
  };
}

function readQualification() {
  return {
    fitScore: Number(fields.fitScore.value || 3),
    need: state.qualification.need || "Unknown",
    timing: state.qualification.timing || "Unknown",
    status: state.qualification.status || "Captured"
  };
}

function readSettings() {
  return {
    workspaceUrl: fields.workspaceUrl.value.trim(),
    syncToken: fields.syncToken.value.trim(),
    defaultTone: fields.defaultTone.value,
    defaultOutreachAngle: els.defaultAngle.value
  };
}

async function persistState(patch) {
  state = normalizeState({ ...state, ...patch });
  await chrome.runtime.sendMessage({ type: "CMF_UPDATE_ASSISTANT_STATE", patch });
}

async function addLocalActivity(message) {
  state.activityLog = [{ at: new Date().toISOString(), message }, ...(state.activityLog || [])].slice(0, 5);
  renderActivity(state.activityLog);
  await chrome.runtime.sendMessage({ type: "CMF_UPDATE_ASSISTANT_STATE", patch: { activityLog: state.activityLog } });
}

function updateAngle(value) {
  state.outreachAngle = value;
  els.customAngleWrap.classList.toggle("hidden", value !== "Custom");
  renderChipGroup(els.angleOptions, ANGLES, value, updateAngle);
  persistState({ outreachAngle: value, customAngle: els.customAngle.value.trim() });
}

function updateQualification(patch) {
  state.qualification = { ...state.qualification, ...patch };
  renderQualification();
  persistState({ qualification: state.qualification });
}

function showTab(id) {
  els.tabs.forEach((tab) => tab.classList.toggle("active", tab.dataset.tab === id));
  els.panels.forEach((panel) => panel.classList.toggle("active", panel.id === id));
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0];
}

function setText(element, text, muted) {
  element.textContent = text;
  element.classList.toggle("not-detected", Boolean(muted));
}

function renderCaptureField(element, value, meta, muted) {
  const confidence = Number(meta?.confidence || 0);
  const badge = meta?.source === "user" ? "User Added" : confidenceLabel(confidence);
  element.classList.toggle("not-detected", Boolean(muted));
  const valueSpan = document.createElement("span");
  valueSpan.textContent = value;
  const badgeSpan = document.createElement("span");
  badgeSpan.className = `confidence-badge ${confidenceClass(confidence, meta?.source)}`;
  badgeSpan.textContent = badge;
  element.replaceChildren(valueSpan, badgeSpan);
}

function userAddedMeta() {
  return { source: "user", confidence: 100 };
}

function confidenceLabel(value) {
  if (value >= 80) return "High Confidence";
  if (value >= 55) return "Medium Confidence";
  if (value > 0) return "Low Confidence";
  return "Needs Review";
}

function confidenceClass(value, source) {
  if (source === "user") return "user";
  if (value >= 80) return "high";
  if (value >= 55) return "medium";
  return "low";
}

function formatConfidencePercent(value) {
  const numeric = Number(value || 0);
  return numeric ? `${numeric}%` : "0%";
}

function formatSource(value = "fallback") {
  const labels = {
    metadata: "Metadata",
    hero: "Hero",
    experience: "Experience Section",
    location: "Location Layer",
    viewport: "Viewport",
    fallback: "Fallback"
  };
  return labels[value] || value;
}

function setStatus(message, type = "") {
  els.statusMsg.textContent = message;
  els.statusMsg.className = `status ${type}`.trim();
}

function setBusy(button, busy, text) {
  if (busy) {
    button.dataset.originalText = button.textContent;
    button.textContent = text || "Working...";
    button.disabled = true;
    return;
  }
  button.textContent = button.dataset.originalText || button.textContent;
  button.disabled = false;
}

function formatDate(value) {
  return value.toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" });
}

function formatTime(value) {
  if (!value) return "";
  return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
