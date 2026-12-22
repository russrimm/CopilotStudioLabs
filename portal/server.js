/**
 * Dynamic Microsoft Training and Lab Generator — Provisioning Portal Server
 */

import "dotenv/config";
import express from "express";
import { randomUUID } from "crypto";
import { existsSync, createReadStream, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "fs";
import { tmpdir } from "os";
import multer from "multer";
import { basename, dirname, extname, join, resolve } from "path";
import { discoverLabs, getLabContent, isValidLabId, listLabs, refreshLabs } from "./lib/labs.js";
import { validateLab, validateAllLabsCached, validateGeneratedLab } from "./lib/validator.js";
import { scanLabDirectory } from "./lib/lab-builder/lab-gate.js";
import { createStepValidationService, JobConflictError } from "./lib/step-validator/index.js";
import {
  exportGeneratedLab,
  exportLabs,
  isCustomBranding,
  normalizeDocFormats,
  renderGeneratedLabAdminGuide,
  renderGeneratedLabDocx,
  renderGeneratedLabFacilitatorDocx,
  renderGeneratedLabFacilitatorHtml,
  renderGeneratedLabFacilitatorMarkdown,
  renderGeneratedLabFacilitatorPdf,
  renderGeneratedLabHtml,
  renderGeneratedLabMarkdown,
  renderGeneratedLabPdf,
  renderGeneratedLabPptx,
  renderGeneratedLabPrerequisites,
  resolveSafeGeneratedLabDir,
} from "./lib/exporter.js";
import { sendMail } from "./lib/mailer.js";
import {
  BRANDING_UPLOADS_DIR,
  deleteBrandingLogo,
  ensureBrandingStorage,
  escapeHtml,
  getBrandingLogoAbsolutePath,
  loadBranding,
  prependBrandingBanner,
  renderLabEmail,
  saveBranding,
  updateBrandingLogo,
} from "./lib/branding.js";
import { BRANDING_JSON_BODY_LIMIT, BRANDING_JSON_PATHS, registerBrandingRoutes } from "./lib/branding-routes.js";
import {
  BrandProfileError,
  buildCustomization,
  resolveCustomizationBrand,
  resolveLabBrand,
  writeLabCustomization,
} from "./lib/branding-profiles.js";
import { getIndustries, getRoles, getScenario, getSuggestedConfig } from "./lib/scenarios.js";
import { registerUseCaseRoutes, USE_CASE_JSON_BODY_LIMIT, USE_CASE_JSON_PATHS } from "./lib/use-cases/routes.js";
import { getFeaturesByCategory, getFeatures, getHarnesses, LEVELS, validateCatalog } from "./lib/lab-builder/catalog.js";
import { planLab } from "./lib/lab-builder/planner.js";
import { UnknownTopicsError, withUnknownTopicDetails } from "./lib/lab-builder/missing-topics.js";
import { recommend } from "./lib/lab-builder/recommend.js";
import { getConcepts } from "./lib/lab-builder/concepts.js";
import { defaultDifferencesFor } from "./lib/lab-builder/differences.js";
import { getProductGroups, getProducts, productOf } from "./lib/lab-builder/products.js";
import { generateLab } from "./lib/lab-builder/generator.js";
import { learnLookupsEnabled, learnSwitchNotice } from "./lib/lab-builder/learn-switch.js";
import {
  ensurePortalStorageDirs,
  getScreenshotLibraryDiagnostics,
  getStorageDiagnostics,
  resolveGeneratedLabsDir,
  resolvePortalDataDir,
  resolveSafeUploadFile,
} from "./lib/storage-config.js";
import { initBlobPersistence, scheduleBlobSync } from "./lib/blob-persistence.js";
import * as blobPersistence from "./lib/blob-persistence.js";
import { registerCaptureRoutes } from "./lib/capture/routes.js";
import { ownerOf } from "./lib/capture/owner.js";
import { capFilesystemSegment, sanitizeFilesystemTitle } from "./lib/lab-builder/module-samples.js";
import { shortenDownloadFileName } from "./lib/export-names.js";
import { buildAttachmentContentDisposition } from "./lib/lab-builder/topic-documents.js";
import { normalizeDecisions } from "./lib/lab-builder/blockers.js";
import { createRateLimiter, positiveIntFromEnv } from "./lib/rate-limit.js";
import { createBuildQueue, BuildQueueError, isTicket } from "./lib/concurrency/build-queue.js";
import { createVisitorCheck, readClientId, signedInIdentity, visitorKey } from "./lib/concurrency/visitor.js";
import { createAi } from "./lib/ai/index.js";
import { registerAiRoutes } from "./lib/ai/routes.js";
import { AiError } from "./lib/ai/errors.js";
import { writeFileAtomic } from "./lib/concurrency/atomic-file.js";
import { createExportService } from "./lib/exports/export-service.js";
import { PDF_FAILED, createLabPdfService, loadCommittedRegistry } from "./lib/lab-pdf.js";
import { sweepLabLibrary } from "./lib/lab-builder/lab-state.js";
import {
  deleteGeneratedLab,
  generatedLabExists,
  listGeneratedLabs,
  readGeneratedLab,
  readGeneratedLabTopicDocument,
  replaceGeneratedLab,
  resolveGeneratedAsset,
  updateGeneratedLabMeta,
  warmGeneratedLabList,
} from "./lib/lab-builder/generated-labs.js";
import {
  captureLabScreenshots,
  getLabScreenshotsStatus,
  revalidateLabAgainstLearn,
} from "./lib/lab-builder/lab-screenshots.js";
import {
  getFleetLearnDriftStatus,
  scanAllGeneratedLabsAgainstLearn,
} from "./lib/lab-builder/learn-drift-dashboard.js";
import { getTopicService } from "./lib/lab-builder/topic-service.js";
import { learnContext, newTopicCounts, newTopicCountsByLevel, registerTopicRoutes } from "./lib/lab-builder/topic-api.js";
import { addedProductDetails, groupForProduct, readPicklist, registerProductRoutes } from "./lib/lab-builder/product-api.js";
import { registerDraftRoutes } from "./lib/lab-builder/drafts-api.js";
import { applyDeckThemeToBranding, deckThemeOf, effectiveDeckTheme } from "./lib/lab-builder/deck-theme.js";
import { registerDeckThemeRoutes } from "./lib/lab-builder/deck-theme-routes.js";
import { TRAINING_EXPORT_FORMAT, registerTrainingDeckRoutes, sendTrainingExport } from "./lib/lab-builder/training-routes.js";
import { labDiagramExtension, renderLabMarkdown } from "./lib/markdown.js";
import { marked } from "marked";

/* ── Diagram extension for marked (Mermaid + dynamic lab-architecture) ──────
 * Keeps global marked aligned with `renderLabMarkdown()` in `./lib/markdown.js`:
 * - ```mermaid blocks render as <div class="mermaid"> for static labs.
 * - ```lab-architecture blocks render as <figure class="lab-arch"> blueprints. */
marked.use(labDiagramExtension);
import {
  getAllLabResources, getLabResources, checkPrerequisites,
  provision, deprovision, getProvisioningStatus,
} from "./lib/provisioner.js";
import {
  loadSecretsFromKeyVault, getKeyVaultStatus, syncSecretsToKeyVault,
  provisionKeyVault,
} from "./lib/keyvault.js";
import {
  listEnvironments, getEnvironment, createEnvironment, deleteEnvironment,
  getSecureScore, getRecommendations, applyRemediation, getTenantSettings,
  getPendingDeviceCode, isValidEnvironmentId, runForCaller,
} from "./lib/powerplatform.js";
import {
  approveRequest,
  getRequest,
  listRequests,
  loadApprovalConfig,
  rejectRequest,
  saveApprovalConfig,
  submitRequest,
  toPublicApprovalRequest,
} from "./lib/approvals.js";
import { getCurrentUser, clearTokens } from "./lib/auth.js";
import { requireAuth, authConfigSummary, portalAuth, SIGN_IN_URL, SIGN_OUT_URL } from "./lib/require-auth.js";
import { createHostGuard, envFlag, evaluateOpenMode, parseAllowedHosts } from "./lib/open-guard.js";
import { createGates } from "./lib/access.js";
import { installServerErrorMask, sendServerError, serverErrorHandler } from "./lib/server-errors.js";
import { compressResponses, serveCompressedStatic } from "./lib/http-compression.js";
import { loadAgentChatConfig, saveAgentChatConfig } from "./lib/agent-chat.js";

const app = express();
// How many proxy hops sit in front of the portal and may be believed about the caller's address. Azure Container Apps
// puts one (its ingress) in front of the container, so 1 is the default; set PORTAL_TRUST_PROXY to the real count, or to
// "false" when the portal is reached directly. Each visitor also has a browser id (see lib/concurrency/visitor.js), so one
// shared address never throttles everybody even if this is wrong.
function trustProxySetting(raw) {
  const value = String(raw ?? "").trim().toLowerCase();
  if (!value) return 1;
  if (value === "false" || value === "off" || value === "no") return false;
  const hops = Number.parseInt(value, 10);
  return Number.isInteger(hops) && hops >= 0 && hops <= 10 && String(hops) === value ? hops : 1;
}
app.set("trust proxy", trustProxySetting(process.env.PORTAL_TRUST_PROXY));
const PORT = process.env.PORT || 3005;
const HOST = process.env.HOST || "127.0.0.1";
const startupAuth = authConfigSummary();
if (startupAuth.problems.length > 0) {
  console.error(`\nRefusing to start: ${startupAuth.problems.join(" ")}\n`);
  process.exit(1);
}
// Sign-in off on an address other computers can reach is refused unless PORTAL_ALLOW_OPEN=true says it is on purpose.
const openMode = evaluateOpenMode({
  host: HOST,
  authDisabled: !startupAuth.enabled,
  allowOpen: envFlag(process.env.PORTAL_ALLOW_OPEN) === true,
});
if (!openMode.ok) {
  console.error(`\n${openMode.message}\n`);
  process.exit(1);
}
const PROVISION_JOB_RETENTION_MS = 60 * 60 * 1000;
const LABS_ROUTE = "/labs";
const labsRoot = resolve(import.meta.dirname, "..", "labs");
// Walkthrough PDFs made ahead of time (tools/lab-pdf writes here); PORTAL_LAB_PDF_DIR points tests or another machine elsewhere.
const pdfRoot = process.env.PORTAL_LAB_PDF_DIR ? resolve(process.env.PORTAL_LAB_PDF_DIR) : resolve(import.meta.dirname, "..", "dist", "lab-pdfs");
const dataRoot = resolvePortalDataDir();
const feedbackFilePath = resolve(dataRoot, "feedback.json");
const provisionJobs = new Map();
const BRANDING_MAX_FILE_SIZE = 2 * 1024 * 1024;

ensurePortalStorageDirs();
ensureBrandingStorage();

const brandingUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: BRANDING_MAX_FILE_SIZE },
  fileFilter: (_req, file, cb) => {
    // SVG is intentionally excluded: SVG uploads can embed <script> that would
    // execute same-origin when the file is served back from /uploads.
    const allowedMimeTypes = new Set(["image/png", "image/jpeg"]);
    if (allowedMimeTypes.has(file.mimetype)) {
      cb(null, true);
      return;
    }
    cb(new Error("Only PNG and JPG logos are supported."));
  },
});

function encodeUrlPath(path) {
  return path.split("/").map(encodeURIComponent).join("/");
}

function validateRequestedLabIds(value) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("No labs selected");
  }

  const requested = [...new Set(value)];
  const knownLabIds = new Set(discoverLabs().filter((lab) => lab.available).map((lab) => lab.id));
  const invalid = requested.find((labId) => !isValidLabId(labId) || !knownLabIds.has(labId));
  if (invalid) {
    throw new Error(`Invalid or unknown lab id: ${String(invalid)}`);
  }
  return requested;
}

function rewriteLabAssetUrl(url, labId) {
  if (!url || /^(?:[a-z][a-z\d+.-]*:|\/\/|\/|#)/i.test(url)) {
    return url;
  }

  const [, path = "", suffix = ""] = url.match(/^([^?#]*)([?#].*)?$/) || [];
  const normalizedPath = path.replace(/\\/g, "/");
  const resolvedSegments = [];

  for (const segment of normalizedPath.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (resolvedSegments.length === 0) return url;
      resolvedSegments.pop();
      continue;
    }
    resolvedSegments.push(segment);
  }

  if (resolvedSegments.length === 0) return url;

  return `${LABS_ROUTE}/${encodeURIComponent(labId)}/${encodeUrlPath(resolvedSegments.join("/"))}${suffix}`;
}

function rewriteLabHtmlAssetUrls(html, labId) {
  return html.replace(
    /<(img|a)\b([^>]*?)\s(src|href)=(["'])(.*?)\4([^>]*)>/gi,
    (match, tag, before, attribute, quote, url, after) => {
      const tagName = tag.toLowerCase();
      const attributeName = attribute.toLowerCase();
      if ((tagName === "img" && attributeName !== "src") || (tagName === "a" && attributeName !== "href")) {
        return match;
      }

      const rewrittenUrl = rewriteLabAssetUrl(url, labId);
      return `<${tag}${before} ${attribute}=${quote}${rewrittenUrl}${quote}${after}>`;
    },
  );
}

function getBrandingLogoExtension(file) {
  if (file.mimetype === "image/png") return ".png";
  if (file.mimetype === "image/jpeg") return ".jpg";
  return extname(file.originalname || "").toLowerCase() || ".png";
}

function sanitizeBrandingPayload(payload = {}) {
  return {
    companyName: String(payload.companyName ?? "").trim(),
    primaryColor: String(payload.primaryColor ?? "").trim(),
    tagline: String(payload.tagline ?? "").trim(),
  };
}

function loadFeedbackEntries() {
  try {
    if (!existsSync(feedbackFilePath)) return [];
    const raw = readFileSync(feedbackFilePath, "utf8").trim();
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveFeedbackEntries(entries) {
  mkdirSync(dataRoot, { recursive: true });
  writeFileAtomic(feedbackFilePath, JSON.stringify(entries, null, 2));
}

function estimateProvisionSteps(labIds, subscriptionId) {
  let totalSteps = subscriptionId ? 1 : 0;
  totalSteps += 1; // bicep deployment

  for (const labId of labIds) {
    const labResources = getLabResources(labId);
    if (!labResources) continue;

    for (const resource of labResources.resources) {
      if (resource.manual || !resource.provisionable || resource.type === "sharepoint-site") {
        totalSteps += 1;
      }
    }
  }

  return Math.max(totalSteps, 1);
}

function cleanupProvisionJobs() {
  const cutoff = Date.now() - PROVISION_JOB_RETENTION_MS;
  for (const [jobId, job] of provisionJobs.entries()) {
    if (job.status !== "running" && new Date(job.updatedAt).getTime() < cutoff) {
      provisionJobs.delete(jobId);
    }
  }
}

function createProvisionJob({ labIds, location, baseName, subscriptionId }) {
  cleanupProvisionJobs();

  const now = new Date().toISOString();
  const job = {
    jobId: randomUUID(),
    labIds,
    location,
    baseName,
    subscriptionId: subscriptionId || null,
    status: "running",
    totalSteps: estimateProvisionSteps(labIds, subscriptionId),
    steps: [],
    stepIndex: new Map(),
    result: null,
    createdAt: now,
    updatedAt: now,
  };

  provisionJobs.set(job.jobId, job);
  return job;
}

function updateProvisionJob(job, step) {
  const currentIndex = job.stepIndex.get(step.step);
  const nextStep = {
    ...step,
    detail: step.detail || "",
  };

  if (currentIndex === undefined) {
    job.stepIndex.set(step.step, job.steps.length);
    job.steps.push(nextStep);
  } else {
    const currentStep = job.steps[currentIndex];
    job.steps[currentIndex] = {
      ...currentStep,
      ...nextStep,
      detail: nextStep.detail || currentStep.detail || "",
    };
  }

  job.updatedAt = new Date().toISOString();
}

function summarizeProvisionJob(job) {
  if (job.result) {
    return {
      deployed: job.result.success?.length || 0,
      skipped: job.result.skipped?.length || 0,
      failed: job.result.failed?.length || 0,
    };
  }

  return job.steps.reduce((summary, step) => {
    if (step.status === "done") summary.deployed += 1;
    if (step.status === "skipped") summary.skipped += 1;
    if (step.status === "failed") summary.failed += 1;
    return summary;
  }, { deployed: 0, skipped: 0, failed: 0 });
}

function serializeProvisionJob(job) {
  const completedSteps = job.steps.filter((step) => step.status !== "running").length;
  const currentStep = job.steps.find((step) => step.status === "running") || null;

  return {
    jobId: job.jobId,
    baseName: job.baseName,
    location: job.location,
    status: job.status,
    totalSteps: job.totalSteps,
    completedSteps,
    currentStep,
    steps: job.steps,
    summary: summarizeProvisionJob(job),
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

// Load secrets from Key Vault before starting (falls back to .env)
const kvResult = await loadSecretsFromKeyVault();

// Loopback only: answer just the names of this computer, so a web page cannot reach the portal through DNS rebinding.
app.disable("x-powered-by");
app.use(createHostGuard({ bindHost: HOST, extraHosts: parseAllowedHosts(process.env.PORTAL_ALLOWED_HOSTS) }));

app.use((req, res, next) => {
  // No script-src on purpose: index.html has dozens of inline on* handlers, so a strict script-src would break the page.
  // Adding one means moving those handlers to addEventListener first (see docs/portal-sign-in-runbook.md, "What is not covered").
  res.setHeader(
    "Content-Security-Policy",
    "base-uri 'self'; object-src 'none'; frame-ancestors 'none'",
  );
  // req.secure follows X-Forwarded-Proto from the Container Apps ingress (see PORTAL_TRUST_PROXY above).
  if (req.secure) res.setHeader("Strict-Transport-Security", "max-age=31536000");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), geolocation=(), microphone=(), payment=(), usb=()");
  next();
});
// An unexpected failure answers with one plain sentence and a request id; the detail goes to the log (lib/server-errors.js).
installServerErrorMask(app);
// Text, JSON and script answers are sent compressed to a browser that accepts it (lib/http-compression.js; PORTAL_COMPRESSION=off turns it off).
app.use(compressResponses());

// A saved draft can list thousands of sub-topic ids, so its routes take a larger body than the rest of /api/lab-builder.
// This parser must come first: the one below skips a request that is already parsed.
app.use("/api/lab-builder/drafts", express.json({ limit: process.env.LAB_BUILDER_DRAFT_BODY_LIMIT || "320kb" }));
app.use(
  ["/api/lab-builder", "/api/generated-labs/learn-drift", "/api/capture"],
  express.json({ limit: process.env.LAB_BUILDER_BODY_LIMIT || "64kb" }),
);
app.use(BRANDING_JSON_PATHS, express.json({ limit: BRANDING_JSON_BODY_LIMIT }));
app.use(USE_CASE_JSON_PATHS, express.json({ limit: USE_CASE_JSON_BODY_LIMIT }));
// The default for every other JSON body. Order matters: this runs BEFORE requireAuth() below, so someone who is not signed in
// can still make the server read and parse this many bytes before the 401. Keep it small. A route that needs more gets its own
// larger parser above, mounted before this one (as the drafts, branding and use case routes do); never raise this one.
// Every other /api route takes a handful of ids and short text (the largest, /api/export and /api/email, send lab ids and at
// most 32 short replacements).
app.use(express.json({ limit: "64kb" }));
// Express 5 leaves req.body undefined when no body was parsed; handlers
// destructure it, so keep the empty-object default Express 4 provided.
app.use((req, _res, next) => {
  req.body ??= {};
  next();
});
// Harden user-uploaded content: serve strictly validated raster logos from
// `resolvePortalUploadsDir()` (even when mounted outside `portal/public/uploads`),
// blocking path traversal, SVG/HTML markup, and MIME sniffing.
app.use("/uploads", (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
  res.setHeader("Cache-Control", "no-cache");

  if (req.method !== "GET" && req.method !== "HEAD") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const rawPath = String(req.originalUrl || "").split("?")[0];
  const rawSuffix = rawPath.replace(/^\/uploads\/?/i, "");
  if (!rawSuffix) {
    return res.status(404).json({ error: "Asset not found" });
  }
  if (/(?:%2e%2e|%2f|%5c|%00|\.\.|[\\/])/i.test(rawSuffix)) {
    return res.status(400).json({ error: "Invalid upload filename" });
  }

  const fileName = String(req.path || "").replace(/^\/+/, "");
  const resolved = resolveSafeUploadFile(fileName);
  if (resolved.status !== 200) {
    return res.status(resolved.status).json({ error: resolved.error });
  }

  res.type(resolved.type);
  return res.sendFile(resolved.path);
});
// The page, scripts and styles are compressed once and kept; everything else (pictures, anything it does not handle) is express.static as before.
// Pages and scripts have no version in their name, so they are always checked with the server (cheap: a 304). The vendored diagram library and the
// theme sample pictures never change between releases, so a browser may keep them for an hour.
const PUBLIC_DIR = resolve(import.meta.dirname, "public");
const publicCacheControl = (urlPath) => (/^\/(?:vendor|theme-previews)\//.test(urlPath) ? "public, max-age=3600" : "no-cache");
app.use(serveCompressedStatic(PUBLIC_DIR, { cacheControl: publicCacheControl }));
app.use(
  express.static(PUBLIC_DIR, {
    setHeaders(res, filePath) {
      const relative = filePath.slice(PUBLIC_DIR.length).replaceAll("\\", "/");
      res.setHeader("Cache-Control", publicCacheControl(relative));
    },
  }),
);
app.use(LABS_ROUTE, express.static(labsRoot));
app.use(LABS_ROUTE, (_req, res) => {
  res.status(404).json({ error: "Asset not found" });
});

app.get("/healthz", (_req, res) => {
  res.json({
    status: "ok",
    storage: { ...getStorageDiagnostics(), screenshots: getScreenshotLibraryDiagnostics() },
  });
});

// All /api/* routes require sign-in: an Entra ID bearer token, or (PORTAL_AUTH_MODE=container-apps) the identity that
// Container Apps built-in authentication adds. The middleware exempts only the exact routes that authenticate
// themselves (see AUTH_EXEMPT_ROUTES in lib/require-auth.js).
app.use("/api", requireAuth());

const gates = createGates({ auth: portalAuth() });

/** GET /api/me — who the portal thinks you are. No secrets: the header and the tabs a person sees follow it. */
app.get("/api/me", (req, res) => {
  const auth = portalAuth();
  const platformSignIn = auth.config.mode === "container-apps" && !auth.config.disabled;
  res.setHeader("Cache-Control", "no-store");
  res.json({
    signedIn: Boolean(req.user),
    name: req.user ? req.user.name || req.user.upn || "" : "",
    isAdmin: auth.isAdmin(req),
    authMode: auth.config.disabled ? "none" : auth.config.mode,
    signInUrl: platformSignIn ? SIGN_IN_URL : null,
    signOutUrl: platformSignIn ? SIGN_OUT_URL : null,
    features: gates.features(),
  });
});

// Administrator routes. Each answers 403 with one sentence to anyone who is not a portal administrator; the two that spend
// the portal's own Azure or mail credentials also need their switch on (ENABLE_AZURE_DEPLOY, ENABLE_GRAPH_EMAIL; off when
// deployed unless set) and answer 404 when it is off. See lib/access.js. The switch is checked first, so a route that is off
// does not say whether the caller is an administrator.
app.use("/api/provision", gates.requireFeature("azureDeploy"), gates.requireAdmin);
app.use("/api/keyvault", gates.requireFeature("azureDeploy"), gates.requireAdmin);
// /api/pp is the Power Platform administration and the approval workflow. The one exception is the approval callback, which
// carries its own capability token for the person or system that was sent the link.
app.use("/api/pp", (req, res, next) => {
  if (/^\/approval-callback\/?$/i.test(req.path)) return next();
  return gates.requireAdmin(req, res, (err) => {
    if (err) return next(err);
    // The sign-in code for Power Platform is handed only to the administrator whose request started the sign-in.
    return runForCaller(signedInIdentity(req.user) || "local", next);
  });
});
// Everyone may read the assistant's connection (the chat panel needs it); only an administrator may change or remove it.
app.use("/api/agent-chat/config", gates.requireAdminToWrite);
app.use("/api/email", gates.requireFeature("graphEmail"));

const MUTATING_API_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
app.use("/api", (req, res, next) => {
  if (MUTATING_API_METHODS.has(req.method) || req.path === "/pp/approval-callback") {
    res.on("finish", () => {
      scheduleBlobSync();
    });
  }
  next();
});

// ── API Routes ──────────────────────────────────────────────────────────────

/** GET /api/scenarios — List all industry and role scenarios */
app.get("/api/scenarios", (_req, res) => {
  try {
    res.json({
      industries: getIndustries(),
      roles: getRoles(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** GET /api/scenarios/:type/:id — Get a single industry or role scenario */
app.get("/api/scenarios/:type/:id", (req, res) => {
  const { type, id } = req.params;

  if (!["industry", "role"].includes(type)) {
    return res.status(400).json({ error: "Scenario type must be 'industry' or 'role'" });
  }

  const scenario = getScenario(type, id);
  if (!scenario) return res.status(404).json({ error: "Scenario not found" });

  res.json(scenario);
});

/** POST /api/scenarios/configure — Build a suggested template config overlay */
app.post("/api/scenarios/configure", (req, res) => {
  const { industry, roles = [] } = req.body;
  if (!industry) return res.status(400).json({ error: "industry is required" });

  try {
    const config = getSuggestedConfig(industry, roles);
    if (!config) return res.status(404).json({ error: "Industry scenario not found" });
    res.json(config);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Use Case Builder: GET /api/use-cases/options and POST /api/use-cases/generate (behind requireAuth above)
registerUseCaseRoutes(app);

// ── Lab Builder: generate a custom, Microsoft Learn-grounded lab ────────────
// Many people can ask for a lab at once. At most LAB_BUILDER_MAX_ACTIVE build at the same time (default 2); the rest wait
// in line in the order they asked, and one person may hold LAB_BUILDER_MAX_PER_PERSON places (default 2).
const configuredLabBuilderConcurrency = Number(process.env.LAB_BUILDER_MAX_ACTIVE || 2);
const LAB_BUILDER_MAX_ACTIVE = Number.isInteger(configuredLabBuilderConcurrency)
  ? Math.min(8, Math.max(1, configuredLabBuilderConcurrency))
  : 2;
const buildQueue = createBuildQueue({
  concurrency: LAB_BUILDER_MAX_ACTIVE,
  maxPerOwner: positiveIntFromEnv(process.env.LAB_BUILDER_MAX_PER_PERSON, 2),
  maxWaiting: positiveIntFromEnv(process.env.LAB_BUILDER_MAX_WAITING, 50),
  waitTimeoutMs: positiveIntFromEnv(process.env.LAB_BUILDER_QUEUE_WAIT_MS, 150 * 1000),
});
// A build that runs longer than this is stopped, so a stuck one never holds a place for good.
const LAB_BUILDER_BUILD_TIMEOUT_MS = positiveIntFromEnv(process.env.LAB_BUILDER_BUILD_TIMEOUT_MS, 10 * 60 * 1000);

/** One bucket per visitor (their sign-in, else their browser id, else their address), plus a roomier bucket per address. */
function createVisitorLimiter({ windowMs, max }) {
  const multiplier = positiveIntFromEnv(process.env.LAB_BUILDER_RATE_ADDRESS_MULTIPLIER, 8);
  return createVisitorCheck(createRateLimiter({ windowMs, max }), createRateLimiter({ windowMs, max: max * multiplier }));
}

const labBuilderRateCheck = createVisitorLimiter({
  windowMs: positiveIntFromEnv(process.env.LAB_BUILDER_RATE_WINDOW_MS, 3600000),
  max: positiveIntFromEnv(process.env.LAB_BUILDER_RATE_MAX, 10),
});

// Optional AI writing (docs/ai-writing.md). Off unless AI_GENERATION says otherwise; the GitHub Copilot SDK is loaded only
// when a person first asks for it, so the server starts and every other feature works without it. An open portal (sign-in off)
// can never use the owner's Copilot account or a server key: see lib/ai/access.js.
const authSummary = authConfigSummary();
const ai = createAi({
  env: process.env,
  bindHost: HOST,
  authEnabled: authSummary.ready,
  dataDir: dataRoot,
  logger: (line) => console.info(line),
});
registerAiRoutes(app, {
  service: ai.service,
  github: ai.github,
  config: ai.config,
  visitorOf: visitorKey,
  rateCheck: createVisitorLimiter({
    windowMs: positiveIntFromEnv(process.env.AI_RATE_WINDOW_MS, 60000),
    max: positiveIntFromEnv(process.env.AI_RATE_MAX, 60),
  }),
});

// Where generated labs live. The override exists so tests and persistent volumes stay isolated.
const GENERATED_LABS_DIR = resolveGeneratedLabsDir();
const exportService = createExportService({ generatedRoot: GENERATED_LABS_DIR, tempDir: resolve(dataRoot, "tmp") });
// Walkthrough PDFs of the built-in labs (GET /api/labs/:id/pdf): a designed PDF committed in a lab's folder is served while it is
// recorded against the lab's current text (lib/lab-pdfs.json; none by default); else a PDF made ahead of time into pdfRoot while it is
// newer than the lab; else one built in the export pool and kept in PORTAL_LAB_PDF_CACHE_DIR (a folder under the system temp folder
// by default, so nothing is mirrored to storage). PORTAL_LAB_PDF_BUILD=off turns the building off.
const labPdfs = createLabPdfService({
  labsRoot,
  pdfRoot,
  cacheDir: process.env.PORTAL_LAB_PDF_CACHE_DIR ? resolve(process.env.PORTAL_LAB_PDF_CACHE_DIR) : join(tmpdir(), "copilot-studio-labs-lab-pdfs"),
  render: (name, args) => exportService.render(name, args),
  generate: String(process.env.PORTAL_LAB_PDF_BUILD ?? "").trim().toLowerCase() !== "off",
  committed: loadCommittedRegistry(process.env.PORTAL_LAB_PDF_REGISTRY ? resolve(process.env.PORTAL_LAB_PDF_REGISTRY) : resolve(import.meta.dirname, "lib", "lab-pdfs.json")),
});
for (const entry of labPdfs.committedReport()) {
  if (entry.state !== "current") {
    console.warn(`[lab-pdf] The designed PDF recorded for ${entry.labId} (${entry.file}) is ${entry.state === "stale" ? "older than the lab" : "missing"}, so the generated PDF is served instead.`);
  }
}
// Deleting and renaming generated labs is cheap but destructive, so it has its own, looser window.
const labBuilderManageRateCheck = createVisitorLimiter({
  windowMs: positiveIntFromEnv(process.env.LAB_BUILDER_MANAGE_RATE_WINDOW_MS, 3600000),
  max: positiveIntFromEnv(process.env.LAB_BUILDER_MANAGE_RATE_MAX, 60),
});

function manageRateLimited(req, res) {
  const rate = labBuilderManageRateCheck(req);
  if (rate.allowed) return false;
  res.setHeader("Retry-After", String(rate.retryAfterSec));
  res.status(429).json({ error: `Too many changes to generated labs. Try again in ${rate.retryAfterSec}s.` });
  return true;
}

// Screenshot Center: Local Capture Companion pairing, capture jobs, paste/upload, and the shared library.
// Registered after the auth and Blob write-through middleware; only /api/capture/companion/* skips Entra sign-in.
const capturePlatform = registerCaptureRoutes(app, {
  generatedRoot: GENERATED_LABS_DIR,
  scheduleBlobSync,
  manageRateLimited,
  logger: (line) => console.info(line),
});
// Pictures kept from deleted or replaced labs are removed once their 90 days are up: at start (above) and then every day.
setInterval(() => {
  try {
    capturePlatform.screenshots.purgeKept();
    scheduleBlobSync();
  } catch (err) {
    console.warn(`[kept-pictures] Could not remove expired kept pictures: ${err.message}`);
  }
}, 24 * 60 * 60 * 1000).unref();

/** GET /api/lab-builder/features — Catalog that drives the wizard */
app.get("/api/lab-builder/features", (_req, res) => {
  try {
    const products = getProducts();
    const addedDetails = addedProductDetails(products);
    const picklist = readPicklist();
    res.json({
      industries: getIndustries(),
      roles: getRoles(),
      categories: getFeaturesByCategory(),
      productGroups: getProductGroups(),
      products: products.map((p) => ({
        id: p.id,
        name: p.name,
        shortName: p.shortName,
        summary: p.summary,
        group: groupForProduct(p, picklist),
        levels: p.levels,
        hasHarnesses: p.hasHarnesses,
        learnHubUrl: p.learnHubUrl,
        custom: Boolean(p.custom),
        ...addedDetails.get(p.id),
        featureCount: getFeatures().filter((f) => productOf(f) === p.id).length,
      })),
      harnesses: getHarnesses(),
      levels: LEVELS,
      concepts: getConcepts().map(({ id, name, order, summary }) => ({ id, name, order, summary })),
      differenceDefaults: Object.fromEntries(getHarnesses().map((h) => [h.id, defaultDifferencesFor(h.id)])),
      totalFeatures: getFeatures().length,
      learnNewByHarness: newTopicCounts(getTopicService()),
      learnNewByHarnessLevel: newTopicCountsByLevel(getTopicService()),
      catalogIssues: validateCatalog(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Learn topic list: GET /api/lab-builder/topics and POST /api/lab-builder/topics/refresh (behind requireAuth above)
registerTopicRoutes(app, { getService: getTopicService, createRateLimiter, positiveIntFromEnv });
// Products a person adds from a Microsoft Learn documentation hub: /api/lab-builder/products/picklist and /products/mine
registerProductRoutes(app, { getService: getTopicService, createRateLimiter, positiveIntFromEnv });
// Saved drafts of a partly configured lab: /api/lab-builder/drafts (private per signed-in person, one local space with sign-in off)
registerDraftRoutes(app, { dataDir: dataRoot, authEnabled: authConfigSummary().enabled, createRateLimiter, positiveIntFromEnv });

// The PowerPoint theme step: the themes on offer, their sample pictures, and the live preview of a brand profile's colors.
registerDeckThemeRoutes(app);

/**
 * POST /api/lab-builder/recommend — Topics for the chosen vertical, departments,
 * level, and harness, grouped by concept, each with the reasons it was chosen.
 * Pure and read-only: it plans nothing and writes nothing.
 */
app.post("/api/lab-builder/recommend", (req, res) => {
  try {
    const learn = learnContext(getTopicService());
    res.json(withUnknownTopicDetails(recommend(req.body || {}, learn), learn));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/** POST /api/lab-builder/preview — Plan a lab without generating or writing it */
app.post("/api/lab-builder/preview", (req, res) => {
  try {
    const plan = planLab(req.body || {});
    res.json({
      title: plan.title,
      slug: plan.slug,
      difficulty: plan.difficulty,
      duration: plan.duration,
      totalMinutes: plan.totalMinutes,
      estimate: plan.estimate,
      agentName: plan.profile.agentName,
      scenario: {
        problem: plan.profile.problem,
        outcome: plan.profile.outcome,
        sampleQuestions: plan.profile.sampleQuestions,
      },
      modules: plan.features.map((f) => ({
        id: f.id,
        product: productOf(f),
        order: f.order,
        stepOrder: f.stepOrder ?? null,
        recapOrder: f.recapOrder ?? null,
        stepLabel: f.stepLabel,
        name: f.name,
        category: f.category,
        level: f.level,
        role: f.prerequisite ? "prerequisite" : "level",
        minutes: f.minutes,
        summary: f.summary,
        ...(f.harnessPart ? { harnessPart: f.harnessPart } : {}),
        docUrls: f.docUrls || [],
        learnLinks: f.learnLinks || [],
        ...(f.learnTopic?.subtopicChoices?.length ? { subtopics: f.learnTopic.subtopicChoices } : {}),
      })),
      level: plan.level,
      products: plan.products,
      productNames: plan.productNames,
      harness: plan.harness,
      ...(plan.harnessParts ? { harnessMode: plan.harnessMode, harnesses: plan.harnesses, harnessParts: plan.harnessParts } : {}),
      includeKnowledgeCheck: Boolean(plan.includeKnowledgeCheck),
      requiresSharepointSite: Boolean(plan.requiresSharepointSite),
      sharepointSite: plan.sharepointSite
        ? {
            name: plan.sharepointSite.name,
            url: plan.sharepointSite.url,
            label: plan.sharepointSite.label,
            configured: Boolean(plan.sharepointSite.configured),
          }
        : { name: null, url: null, label: null, configured: false },
      droppedOutOfLevel: plan.request.droppedOutOfLevel || [],
      moduleOrder: plan.request.moduleOrder || [],
      excludedSubtopics: plan.request.excludedSubtopics || [],
      deferred: plan.deferred,
      assumedPrereqs: plan.assumedPrereqs,
      relatedLabs: plan.relatedLabs,
      warnings: plan.warnings,
    });
  } catch (err) {
    if (err instanceof UnknownTopicsError) return res.status(422).json({ error: err.message, unknownTopics: err.unknownTopics });
    res.status(400).json({ error: err.message });
  }
});

/**
 * GET /api/lab-builder/build-queue/:ticket — Where one build stands in line, for the wizard's waiting message. The page
 * sends the same ticket in the X-Build-Ticket header of its generate call. Counts only; nobody is named.
 */
app.get("/api/lab-builder/build-queue/:ticket", (req, res) => {
  if (!isTicket(req.params.ticket)) return res.status(400).json({ error: "That is not a build ticket." });
  res.setHeader("Cache-Control", "no-store");
  return res.json(buildQueue.status(req.params.ticket));
});

/** GET /api/lab-builder/build-queue — How many builds run and wait right now. */
app.get("/api/lab-builder/build-queue", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(buildQueue.snapshot());
});

/** POST /api/lab-builder/generate — Build the lab and write it to generated-labs/ */
app.post("/api/lab-builder/generate", async (req, res) => {
  const rate = labBuilderRateCheck(req);
  if (!rate.allowed) {
    res.setHeader("Retry-After", String(rate.retryAfterSec));
    return res.status(429).json({ error: `Lab generation rate limit exceeded. Try again in ${rate.retryAfterSec}s.` });
  }

  const body = req.body || {};
  const replaceLabId = body.replaceLabId;
  if (replaceLabId !== undefined && replaceLabId !== null && !generatedLabExists(GENERATED_LABS_DIR, replaceLabId)) {
    return res.status(400).json({ error: "The lab you chose to replace does not exist." });
  }
  let decisions;
  try {
    decisions = normalizeDecisions(body.decisions);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  // Labs are born customized: snapshot the chosen brand profile and apply per-lab overrides.
  const { brandProfileId, overrides: brandOverrides, ...generateRequest } = body;
  let customization = null;
  if (brandProfileId !== undefined || brandOverrides !== undefined) {
    try {
      customization = buildCustomization({ profileId: brandProfileId, overrides: brandOverrides });
    } catch (err) {
      const status = err instanceof BrandProfileError && err.status !== 404 ? err.status : 400;
      return res.status(status).json({ error: err.message, ...(err.errors ? { errors: err.errors } : {}) });
    }
    // Pre-fill the SharePoint site from the brand default; a site chosen for this lab always wins.
    const brand = resolveCustomizationBrand(customization);
    const hasSite =
      String(generateRequest.sharepointSiteName ?? "").trim() || String(generateRequest.sharepointSiteUrl ?? "").trim();
    if (!hasSite) {
      if (brand.defaultSharepointSiteName) generateRequest.sharepointSiteName = brand.defaultSharepointSiteName;
      if (brand.defaultSharepointSiteUrl) generateRequest.sharepointSiteUrl = brand.defaultSharepointSiteUrl;
    }
  }

  // The PowerPoint theme: an unknown value is refused now, and "Match my brand profile" with nothing to match falls back to the
  // automatic palette, with the reason in the build's warnings (see deck-theme.js).
  let deckThemeNote = "";
  if (generateRequest.deckTheme !== undefined && generateRequest.deckTheme !== null) {
    try {
      const check = effectiveDeckTheme(generateRequest.deckTheme, resolveLabBrand(customization ? { customization } : null));
      generateRequest.deckTheme = check.theme;
      deckThemeNote = check.message;
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  const controller = new AbortController();
  const cancel = () => {
    if (!res.writableEnded) controller.abort("Client disconnected");
  };
  req.once("aborted", cancel);
  res.once("close", cancel);
  // Wait for a turn. Leaving the page (or Cancel) while waiting leaves the line without ever starting a build.
  const ticketHeader = req.get("x-build-ticket");
  let turn;
  try {
    turn = await buildQueue.enter({ owner: visitorKey(req), ticket: isTicket(ticketHeader) ? ticketHeader : undefined, signal: controller.signal });
  } catch (err) {
    req.off("aborted", cancel);
    res.off("close", cancel);
    if (!(err instanceof BuildQueueError)) return res.status(500).json({ error: err.message });
    if (err.code === "cancelled") return undefined;
    res.setHeader("Retry-After", String(err.retryAfterSec));
    return res.status(err.status).json({ error: err.message, code: err.code });
  }
  const buildTimeoutMessage = "This lab took too long to build and was stopped. Try again with fewer topics.";
  let timedOut = false;
  const buildTimer = setTimeout(() => {
    timedOut = true;
    controller.abort(buildTimeoutMessage);
  }, LAB_BUILDER_BUILD_TIMEOUT_MS);
  buildTimer.unref?.();
  // Capturing needs a tenant sign-in, so it never runs inside this request:
  // a Local Capture Companion job is queued afterward when one is connected.
  const wantsCapture = Boolean(body.captureScreenshots);
  let aiWriter = null;
  try {
    // Optional AI writing: check the mode, the visitor, the model and the daily limits before anything is built. A refusal
    // is a plain message, and the lab is not built, so nobody gets a lab they did not ask for.
    if (generateRequest.ai && generateRequest.ai.enabled === true) {
      aiWriter = await ai.service.authorize(req, generateRequest.ai);
    }
    const aiVisitor = visitorKey(req);
    const result = await generateLab({ ...generateRequest, captureScreenshots: false }, {
      outputRoot: GENERATED_LABS_DIR,
      // Learn lookups are always on: a request that says otherwise (an old page, an old saved draft, a hand-made call) is ignored.
      // Only the operator's LAB_BUILDER_LEARN=off (see learn-switch.js) turns them off, for every build, never per request.
      useLearnMcp: learnLookupsEnabled(),
      useLlm: body.useLlm !== false,
      captureScreenshots: false,
      captureMode: typeof body.captureMode === "string" ? body.captureMode : typeof body.screenshotMode === "string" ? body.screenshotMode : "auto",
      decisions,
      decisionSource: "portal",
      signal: controller.signal,
      ai: aiWriter,
      onAiProgress: (p) => ai.service.setProgress(aiVisitor, isTicket(ticketHeader) ? ticketHeader : null, { done: p.done, total: p.total, stage: p.part || "ai", prompts: p.requests || 0 }),
    });
    if (isTicket(ticketHeader)) ai.service.setProgress(aiVisitor, ticketHeader, { finished: true });

    if (timedOut) return res.status(504).json({ error: buildTimeoutMessage });

    if (deckThemeNote && result.plan?.warnings && !result.plan.warnings.includes(deckThemeNote)) result.plan.warnings.push(deckThemeNote);
    // Who decided what belongs in the server log, never in the lab artifact —
    // the manifest travels with the lab and can be exported and emailed.
    for (const record of result.decisionLog || []) {
      console.info(
        `[lab-builder] ${req.user?.upn || "anonymous"} resolved "${record.code}" as "${record.chosen.id}" at ${record.decidedAt}`,
      );
    }

    if (result.status === "blocked" || result.status === "cancelled") {
      return res.json({
        status: result.status,
        blockers: result.blockers,
        decisions: result.decisions,
        title: result.plan.title,
        warnings: result.warnings,
      });
    }

    const replacement =
      replaceLabId !== undefined && replaceLabId !== null
        ? replaceGeneratedLab(GENERATED_LABS_DIR, replaceLabId, result.labId)
        : { replaced: false };
    const replaced = replacement.replaced;

    if (customization) {
      writeLabCustomization(result.outputDir, customization);
      if (result.manifest && typeof result.manifest === "object") result.manifest.customization = customization;
    }

    const screenshotState = result.screenshotState || getLabScreenshotsStatus(GENERATED_LABS_DIR, result.labId).body || null;
    let captureCompanion = null;
    if (wantsCapture) {
      captureCompanion = await capturePlatform.companionFallbackForLab({
        labId: result.labId,
        onlyMissing: true,
        createdBy: req.user?.upn || req.user?.oid || null,
        ownerKey: ownerOf(req),
      });
    }

    res.json({
      status: "complete",
      labId: result.labId,
      replacedLabId: replaced ? replaceLabId : null,
      // What happened to the original lab's pictures, or why the original lab was kept (it is never removed with a picture unsaved).
      replacedPictures: replacement.pictures || null,
      replaceError: replacement.error || null,
      outputDir: result.outputDir,
      title: result.plan.title,
      difficulty: result.plan.difficulty,
      duration: result.plan.duration,
      markdown: result.markdown,
      manifest: result.manifest,
      topicDocuments: result.topicDocuments || result.manifest?.topicDocuments || [],
      adminPrerequisites: result.adminPrerequisites,
      screenshotState,
      screenshotCapture: wantsCapture
        ? {
            ok: false,
            status: captureCompanion?.queued ? "queued" : "not-queued",
            message: captureCompanion?.message || null,
            cliCommand: screenshotState?.cliCommand || null,
            cliCommandHeaded: screenshotState?.cliCommand || null,
            companion: captureCompanion,
          }
        : result.screenshotCapture || null,
      captureQueued: Boolean(captureCompanion?.queued),
      captureJobId: captureCompanion?.jobId || null,
      captureReason: wantsCapture && !captureCompanion?.queued ? captureCompanion?.reason || "not-queued" : null,
      validation: result.validation,
      qa: result.qa,
      warnings: result.plan.warnings,
    });
  } catch (err) {
    if (timedOut) {
      if (!res.writableEnded) res.status(504).json({ error: buildTimeoutMessage });
    } else if (err instanceof AiError) {
      if (!res.writableEnded) res.status(err.status).json({ error: err.message, code: err.code });
    } else if (err instanceof UnknownTopicsError) {
      // Some topics the page selected are no longer in the list: say which, so the page can remove them and ask again.
      if (!res.writableEnded) res.status(422).json({ error: err.message, unknownTopics: err.unknownTopics });
    } else if (!res.writableEnded && !controller.signal.aborted) {
      res.status(400).json({ error: err.message });
    }
  } finally {
    clearTimeout(buildTimer);
    aiWriter?.release();
    turn.release();
    req.off("aborted", cancel);
    res.off("close", cancel);
  }
});

/** GET /api/lab-builder/generated — List previously generated labs */
app.get("/api/lab-builder/generated", (_req, res) => {
  try {
    res.json(listGeneratedLabs(GENERATED_LABS_DIR));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** GET /api/lab-builder/generated/:labId — Read a generated lab's markdown */
app.get("/api/lab-builder/generated/:labId", (req, res) => {
  const found = resolveSafeGeneratedLabDir(GENERATED_LABS_DIR, req.params.labId);
  const branding = resolveLabBrand(found.status === 200 ? found.manifest : null);
  const renderPreview = isCustomBranding(branding)
    ? (md) => renderLabMarkdown(prependBrandingBanner(md, branding))
    : renderLabMarkdown;
  const { status, body } = readGeneratedLab(GENERATED_LABS_DIR, req.params.labId, renderPreview);
  res.status(status).json(body);
});

/** The standalone prerequisites checklist: `prerequisites-docx`, `-pdf`, `-html`, `-md` (or `-markdown`). */
const PREREQUISITES_EXPORT_FORMAT = /^prerequisites-(?:docx|pdf|html|md|markdown)$/;
/** The Administrator setup guide: `admin-guide-docx`, `-pdf`, `-html`, `-md` (or `-markdown`). */
const ADMIN_GUIDE_EXPORT_FORMAT = /^admin-guide-(?:docx|pdf|html|md|markdown)$/;
/** The Readiness sheet: `readiness-sheet-docx`, `-pdf`, `-html`, `-md` (or `-markdown`). */
const READINESS_SHEET_EXPORT_FORMAT = /^readiness-sheet-(?:docx|pdf|html|md|markdown)$/;

async function handleGeneratedLabExport(req, res) {
  const format = String(req.query?.format ?? req.body?.format ?? "zip").trim().toLowerCase();
  if (
    format !== "zip" &&
    format !== "md" &&
    format !== "markdown" &&
    format !== "html" &&
    format !== "docx" &&
    format !== "pptx" &&
    format !== "pdf" &&
    format !== "facilitator-docx" &&
    format !== "facilitator-pdf" &&
    format !== "facilitator-md" &&
    format !== "facilitator-markdown" &&
    format !== "facilitator-html" &&
    !TRAINING_EXPORT_FORMAT.test(format) &&
    !PREREQUISITES_EXPORT_FORMAT.test(format) &&
    !ADMIN_GUIDE_EXPORT_FORMAT.test(format) &&
    !READINESS_SHEET_EXPORT_FORMAT.test(format)
  ) {
    return res.status(400).json({
      error:
        "format must be 'zip', 'html', 'docx', 'pptx', 'pdf', 'md', 'facilitator-docx', 'facilitator-pdf', 'facilitator-md', 'facilitator-html', 'training', 'training-complete', 'training-foundations', 'prerequisites-docx', 'prerequisites-pdf', 'prerequisites-html', 'prerequisites-md', 'admin-guide-docx', 'admin-guide-pdf', 'admin-guide-html', 'admin-guide-md', 'readiness-sheet-docx', 'readiness-sheet-pdf', 'readiness-sheet-html', or 'readiness-sheet-md'.",
    });
  }

  let selectedZipFormats = null;
  if (format === "zip") {
    try {
      selectedZipFormats = normalizeDocFormats(
        req.query?.formats ?? req.body?.formats ?? req.query?.docFormats ?? req.body?.docFormats,
      );
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message });
    }
  }

  let replacements = {};
  try {
    replacements = sanitizeReplacements(req.body?.replacements);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const found = resolveSafeGeneratedLabDir(GENERATED_LABS_DIR, req.params.labId);
  if (found.status !== 200) {
    return res.status(found.status).json({ error: found.error });
  }

  const buildExportContentDisposition = (ext, suffix = "") => {
    let preferredBase = "";
    try {
      const manifestPath = join(found.labDir, "manifest.json");
      if (existsSync(manifestPath)) {
        const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
        if (manifest && typeof manifest.title === "string" && manifest.title.trim()) {
          preferredBase = capFilesystemSegment(sanitizeFilesystemTitle(manifest.title, ""), 80, "");
        }
      }
    } catch {
      preferredBase = "";
    }
    const fallbackName = `${found.labId}${suffix}.${ext}`;
    // A downloaded file name is held to 120 characters (word boundary, extension kept) so saving into a deep folder works.
    const preferredName = shortenDownloadFileName(preferredBase ? `${preferredBase}${suffix}.${ext}` : fallbackName);
    const encodedUtf8 = encodeURIComponent(preferredName).replace(
      /['()*]/g,
      (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
    );
    return `attachment; filename="${fallbackName}"; filename*=UTF-8''${encodedUtf8}`;
  };

  const buildFacilitatorContentDisposition = (ext, renderedTitle = "") => {
    let baseTitle = "";
    if (renderedTitle && typeof renderedTitle === "string" && renderedTitle.trim()) {
      baseTitle = capFilesystemSegment(sanitizeFilesystemTitle(renderedTitle, ""), 80, "");
    }
    if (!baseTitle) {
      try {
        const manifestPath = join(found.labDir, "manifest.json");
        if (existsSync(manifestPath)) {
          const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
          if (manifest && typeof manifest.title === "string" && manifest.title.trim()) {
            baseTitle = capFilesystemSegment(sanitizeFilesystemTitle(manifest.title, ""), 80, "");
          }
        }
      } catch {
        baseTitle = "";
      }
    }
    const cleanBase = baseTitle || found.labId;
    const preferredName = shortenDownloadFileName(`${cleanBase} - Facilitator Guide.${ext}`);
    const asciiSafeName = preferredName.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
    const encodedUtf8 = encodeURIComponent(preferredName).replace(
      /['()*]/g,
      (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
    );
    return `attachment; filename="${asciiSafeName}"; filename*=UTF-8''${encodedUtf8}`;
  };

  if (TRAINING_EXPORT_FORMAT.test(format)) {
    return sendTrainingExport(res, { generatedLabsDir: GENERATED_LABS_DIR, labId: found.labId, format });
  }

  if (ADMIN_GUIDE_EXPORT_FORMAT.test(format)) {
    try {
      const rendered = await exportService.render("renderGeneratedLabAdminGuide", [
        GENERATED_LABS_DIR,
        found.labId,
        format.slice("admin-guide-".length),
        replacements,
      ]);
      if (rendered.status !== 200) {
        return res.status(rendered.status).json({ error: rendered.error });
      }
      const preferredName = shortenDownloadFileName(`${rendered.baseName}.${rendered.ext}`);
      const asciiSafeName = preferredName.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
      const encodedUtf8 = encodeURIComponent(preferredName).replace(
        /['()*]/g,
        (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
      );
      res.setHeader("Content-Type", rendered.contentType);
      res.setHeader("Content-Disposition", `attachment; filename="${asciiSafeName}"; filename*=UTF-8''${encodedUtf8}`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.send(rendered.buffer ?? rendered.text);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  }

  if (READINESS_SHEET_EXPORT_FORMAT.test(format)) {
    try {
      const rendered = await exportService.render("renderGeneratedLabReadinessSheet", [
        GENERATED_LABS_DIR,
        found.labId,
        format.slice("readiness-sheet-".length),
        replacements,
      ]);
      if (rendered.status !== 200) {
        return res.status(rendered.status).json({ error: rendered.error });
      }
      const preferredName = shortenDownloadFileName(`${rendered.baseName}.${rendered.ext}`);
      const asciiSafeName = preferredName.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
      const encodedUtf8 = encodeURIComponent(preferredName).replace(
        /['()*]/g,
        (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
      );
      res.setHeader("Content-Type", rendered.contentType);
      res.setHeader("Content-Disposition", `attachment; filename="${asciiSafeName}"; filename*=UTF-8''${encodedUtf8}`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.send(rendered.buffer ?? rendered.text);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  }

  if (PREREQUISITES_EXPORT_FORMAT.test(format)) {
    try {
      const rendered = await exportService.render("renderGeneratedLabPrerequisites", [
        GENERATED_LABS_DIR,
        found.labId,
        format.slice("prerequisites-".length),
        replacements,
      ]);
      if (rendered.status !== 200) {
        return res.status(rendered.status).json({ error: rendered.error });
      }
      const preferredName = shortenDownloadFileName(`${rendered.baseName}.${rendered.ext}`);
      const asciiSafeName = preferredName.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
      const encodedUtf8 = encodeURIComponent(preferredName).replace(
        /['()*]/g,
        (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
      );
      res.setHeader("Content-Type", rendered.contentType);
      res.setHeader("Content-Disposition", `attachment; filename="${asciiSafeName}"; filename*=UTF-8''${encodedUtf8}`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.send(rendered.buffer ?? rendered.text);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  }

  if (format === "facilitator-docx") {
    try {
      const rendered = await exportService.render("renderGeneratedLabFacilitatorDocx", [
        GENERATED_LABS_DIR,
        found.labId,
        replacements,
      ]);
      if (rendered.status !== 200) {
        return res.status(rendered.status).json({ error: rendered.error });
      }
      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      );
      res.setHeader(
        "Content-Disposition",
        buildFacilitatorContentDisposition("docx", rendered.title),
      );
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.send(rendered.buffer);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  }

  if (format === "facilitator-pdf") {
    try {
      const rendered = await exportService.render("renderGeneratedLabFacilitatorPdf", [
        GENERATED_LABS_DIR,
        found.labId,
        replacements,
      ]);
      if (rendered.status !== 200) {
        return res.status(rendered.status).json({ error: rendered.error });
      }
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        buildFacilitatorContentDisposition("pdf", rendered.title),
      );
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.send(rendered.buffer);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  }

  if (format === "facilitator-md" || format === "facilitator-markdown") {
    try {
      const rendered = await exportService.render("renderGeneratedLabFacilitatorMarkdown", [
        GENERATED_LABS_DIR,
        found.labId,
        replacements,
      ]);
      if (rendered.status !== 200) {
        return res.status(rendered.status).json({ error: rendered.error });
      }
      res.setHeader("Content-Type", "text/markdown; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        buildFacilitatorContentDisposition("md", rendered.title),
      );
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.send(rendered.markdown);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  }

  if (format === "facilitator-html") {
    try {
      const rendered = await exportService.render("renderGeneratedLabFacilitatorHtml", [
        GENERATED_LABS_DIR,
        found.labId,
        replacements,
      ]);
      if (rendered.status !== 200) {
        return res.status(rendered.status).json({ error: rendered.error });
      }
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        buildFacilitatorContentDisposition("html", rendered.title),
      );
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.send(rendered.html);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  }

  if (format === "html") {
    try {
      const rendered = await exportService.render("renderGeneratedLabHtml", [
        GENERATED_LABS_DIR,
        found.labId,
        replacements,
        { resolveAsset: true },
      ]);
      if (rendered.status !== 200) {
        return res.status(rendered.status).json({ error: rendered.error });
      }
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Content-Disposition", buildExportContentDisposition("html"));
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.send(rendered.html);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  }

  if (format === "docx") {
    try {
      const rendered = await exportService.render("renderGeneratedLabDocx", [
        GENERATED_LABS_DIR,
        found.labId,
        replacements,
        { resolveAsset: true },
      ]);
      if (rendered.status !== 200) {
        return res.status(rendered.status).json({ error: rendered.error });
      }
      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      );
      res.setHeader("Content-Disposition", buildExportContentDisposition("docx"));
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.send(rendered.buffer);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  }

  if (format === "pptx") {
    try {
      const rendered = await exportService.render("renderGeneratedLabPptx", [
        GENERATED_LABS_DIR,
        found.labId,
        replacements,
        { resolveAsset: true },
      ]);
      if (rendered.status !== 200) {
        return res.status(rendered.status).json({ error: rendered.error });
      }
      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      );
      res.setHeader("Content-Disposition", buildExportContentDisposition("pptx"));
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.send(rendered.buffer);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  }

  if (format === "pdf") {
    try {
      const rendered = await exportService.render("renderGeneratedLabPdf", [
        GENERATED_LABS_DIR,
        found.labId,
        replacements,
        { resolveAsset: true },
      ]);
      if (rendered.status !== 200) {
        return res.status(rendered.status).json({ error: rendered.error });
      }
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", buildExportContentDisposition("pdf"));
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.send(rendered.buffer);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  }

  if (format === "md" || format === "markdown") {
    try {
      const rendered = await exportService.render("renderGeneratedLabMarkdown", [GENERATED_LABS_DIR, found.labId, replacements]);
      if (rendered.status !== 200) {
        return res.status(rendered.status).json({ error: rendered.error });
      }
      res.setHeader("Content-Type", "text/markdown; charset=utf-8");
      res.setHeader("Content-Disposition", buildExportContentDisposition("md"));
      res.setHeader("X-Content-Type-Options", "nosniff");
      return res.send(rendered.markdown);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  }

  // The ZIP is built in a worker into a staging file, then streamed, so building it never holds up other people.
  let staged = null;
  try {
    staged = await exportService.buildZip(found.labId, replacements, { formats: selectedZipFormats });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
  }
  res.setHeader("Content-Type", "application/zip");
  // "<short lab name> - Lab package.zip", at most 50 characters, so the folder Explorer makes from it stays short too.
  res.setHeader("Content-Disposition", buildAttachmentContentDisposition(staged.fileName || `${found.labId.slice(0, 40)}.zip`));
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Length", String(statSync(staged.file).size));
  const source = createReadStream(staged.file);
  const cleanup = () => {
    source.destroy();
    staged.remove();
  };
  res.once("close", cleanup);
  source.once("error", (err) => {
    cleanup();
    if (!res.headersSent) res.status(500).json({ error: err.message });
    else if (!res.writableEnded) res.destroy(err);
  });
  source.pipe(res);
}

function handleGeneratedLabValidate(req, res) {
  const { status, body } = validateGeneratedLab(GENERATED_LABS_DIR, req.params.labId);
  res.status(status).json(body);
}

async function handleGeneratedLabTopicDocument(req, res) {
  const found = resolveSafeGeneratedLabDir(GENERATED_LABS_DIR, req.params.labId);
  const branding = resolveLabBrand(found.status === 200 ? found.manifest : null);
  const customBranding = isCustomBranding(branding);
  const logoPath = customBranding ? getBrandingLogoAbsolutePath(branding.logo) : null;
  const logoBuffer = logoPath && existsSync(logoPath) ? readFileSync(logoPath) : null;
  const deckTheme = deckThemeOf(found.status === 200 ? found.manifest : null);

  let result;
  try {
    result = await exportService.render("readGeneratedLabTopicDocument", [
      GENERATED_LABS_DIR,
      req.params.labId,
      req.params.order,
      req.params.format,
      {
        customBranding,
        branding: applyDeckThemeToBranding(
          customBranding
            ? {
                companyName: branding.companyName,
                tagline: branding.tagline,
                primaryColor: branding.primaryColor,
                secondaryColor: branding.secondaryColor,
                font: branding.font,
                coverSubtitle: branding.coverSubtitle,
                footerText: branding.footerText,
                logoBuffer,
              }
            : null,
          deckTheme,
        ),
      },
    ]);
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
  }
  if (result.status !== 200) {
    return res.status(result.status).json(result.body);
  }
  res.setHeader("Content-Type", result.contentType);
  res.setHeader("Content-Disposition", result.contentDisposition);
  res.setHeader("X-Content-Type-Options", "nosniff");
  return res.send(result.buffer);
}

/** GET /api/lab-builder/generated/:labId/topics/:order/:format — Download a per-topic Word (.docx) or PowerPoint (.pptx) file named per lab */
app.get("/api/lab-builder/generated/:labId/topics/:order/:format", handleGeneratedLabTopicDocument);
app.get("/api/generated-labs/:labId/topics/:order/:format", handleGeneratedLabTopicDocument);

/** GET /api/lab-builder/generated/:labId/training[/:deck[/:format]] — The pre-lab training decks: list, download, or outline */
registerTrainingDeckRoutes(app, { generatedLabsDir: GENERATED_LABS_DIR });

/** GET /api/lab-builder/generated/:labId/prerequisites — Preview of the standalone prerequisites checklist (what the customer receives) */
async function handleGeneratedLabPrerequisitesPreview(req, res) {
  try {
    const rendered = await exportService.render("renderGeneratedLabPrerequisites", [GENERATED_LABS_DIR, req.params.labId, "html"]);
    if (rendered.status !== 200) {
      return res.status(rendered.status).json({ error: rendered.error });
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.json({
      title: rendered.title,
      baseName: rendered.baseName,
      itemCount: rendered.model.itemCount,
      sections: rendered.model.sections.map((s) => ({ title: s.title, itemCount: s.items.length })),
      roles: rendered.model.roles.map((r) => ({ label: r.label, itemCount: r.items.length })),
      html: rendered.text,
    });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
  }
}
app.get("/api/lab-builder/generated/:labId/prerequisites", handleGeneratedLabPrerequisitesPreview);
app.get("/api/generated-labs/:labId/prerequisites", handleGeneratedLabPrerequisitesPreview);

/** GET /api/lab-builder/generated/:labId/admin-guide — Preview of the Administrator setup guide (admin settings only, never in learner guides) */
async function handleGeneratedLabAdminGuidePreview(req, res) {
  try {
    const rendered = await exportService.render("renderGeneratedLabAdminGuide", [GENERATED_LABS_DIR, req.params.labId, "html"]);
    if (rendered.status !== 200) {
      return res.status(rendered.status).json({ error: rendered.error });
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.json({
      title: rendered.title,
      baseName: rendered.baseName,
      itemCount: rendered.model.itemCount,
      sections: rendered.model.sections.map((s) => ({ title: s.title, itemCount: s.items.length })),
      roles: rendered.model.roles.map((r) => ({ label: r.label, itemCount: r.items.length })),
      html: rendered.text,
    });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
  }
}
app.get("/api/lab-builder/generated/:labId/admin-guide", handleGeneratedLabAdminGuidePreview);
app.get("/api/generated-labs/:labId/admin-guide", handleGeneratedLabAdminGuidePreview);

/** GET|POST /api/lab-builder/generated/:labId/export — Download a generated lab as ZIP or Markdown */
app.get("/api/lab-builder/generated/:labId/export", handleGeneratedLabExport);
app.post("/api/lab-builder/generated/:labId/export", handleGeneratedLabExport);
app.get("/api/generated-labs/:labId/export", handleGeneratedLabExport);
app.post("/api/generated-labs/:labId/export", handleGeneratedLabExport);

/** GET /api/lab-builder/generated/:labId/validate — Run structural validation against a generated lab */
app.get("/api/lab-builder/generated/:labId/validate", handleGeneratedLabValidate);
app.get("/api/generated-labs/:labId/validate", handleGeneratedLabValidate);

/** GET /api/lab-builder/generated/:labId/gate — Lab gate: gaps a teacher would hit (cut-off steps, pending pictures, generic checks) */
function handleGeneratedLabGate(req, res) {
  const found = resolveSafeGeneratedLabDir(GENERATED_LABS_DIR, req.params.labId);
  if (found.status !== 200) return res.status(found.status).json({ error: found.error });
  try {
    res.json({ labId: found.labId, ...scanLabDirectory(found.labDir) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}
app.get("/api/lab-builder/generated/:labId/gate", handleGeneratedLabGate);
app.get("/api/generated-labs/:labId/gate", handleGeneratedLabGate);

/** PATCH /api/lab-builder/generated/:labId — Rename a generated lab or change its notes */
app.patch("/api/lab-builder/generated/:labId", (req, res) => {
  if (manageRateLimited(req, res)) return;
  const { status, body } = updateGeneratedLabMeta(GENERATED_LABS_DIR, req.params.labId, req.body);
  res.status(status).json(body);
});

/** DELETE /api/lab-builder/generated/:labId — Remove a generated lab (never a hand-written one) */
app.delete("/api/lab-builder/generated/:labId", (req, res) => {
  if (manageRateLimited(req, res)) return;
  const { status, body } = deleteGeneratedLab(GENERATED_LABS_DIR, req.params.labId);
  res.status(status).json(body);
});

/** GET /api/lab-builder/generated/:labId/screenshots — Per-lab Playwright screenshot plan & MS Learn sync status */
function handleGeneratedLabScreenshotsGet(req, res) {
  const { status, body } = getLabScreenshotsStatus(GENERATED_LABS_DIR, req.params.labId);
  return res.status(status).json(body);
}
app.get("/api/lab-builder/generated/:labId/screenshots", handleGeneratedLabScreenshotsGet);
app.get("/api/generated-labs/:labId/screenshots", handleGeneratedLabScreenshotsGet);

/** POST /api/lab-builder/generated/:labId/screenshots/revalidate — Check live MS Learn for drift & optionally auto-update steps + screenshots */
async function handleGeneratedLabScreenshotsRevalidate(req, res) {
  if (manageRateLimited(req, res)) return;
  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  const autoCapture = Boolean(body.autoCapture);
  const autoUpdate = Boolean(body.autoUpdate ?? autoCapture);
  const updateSteps = body.updateSteps !== undefined ? Boolean(body.updateSteps) : autoUpdate;
  const onlyStale = body.onlyStale !== false;
  const mode = typeof body.mode === "string" ? body.mode : "headless";
  try {
    const result = await revalidateLabAgainstLearn(GENERATED_LABS_DIR, req.params.labId, {
      autoUpdate,
      updateSteps,
      autoCapture,
      onlyStale,
      mode,
    });
    return res.status(result.status).json(result.body);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
app.post("/api/lab-builder/generated/:labId/screenshots/revalidate", handleGeneratedLabScreenshotsRevalidate);
app.post("/api/generated-labs/:labId/screenshots/revalidate", handleGeneratedLabScreenshotsRevalidate);

/** GET /api/lab-builder/learn-drift — Cached fleet-wide MS Learn drift status across all saved generated labs */
function handleFleetLearnDriftGet(_req, res) {
  try {
    return res.json(getFleetLearnDriftStatus(GENERATED_LABS_DIR));
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
app.get("/api/lab-builder/learn-drift", handleFleetLearnDriftGet);
app.get("/api/generated-labs/learn-drift", handleFleetLearnDriftGet);

/** POST /api/lab-builder/learn-drift/scan — Bulk re-validate & optionally auto-update saved labs against MS Learn */
async function handleFleetLearnDriftScan(req, res) {
  if (manageRateLimited(req, res)) return;
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
    return res.status(400).json({ error: "Request body must be a JSON object." });
  }
  const body = req.body;
  try {
    const result = await scanAllGeneratedLabsAgainstLearn(GENERATED_LABS_DIR, {
      labIds: body.labIds,
      autoUpdate: Boolean(body.autoUpdate),
      bypassCache: body.bypassCache !== false,
    });
    return res.status(result.status).json(result.body);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
app.post("/api/lab-builder/learn-drift/scan", handleFleetLearnDriftScan);
app.post("/api/generated-labs/learn-drift/scan", handleFleetLearnDriftScan);

/** POST /api/lab-builder/generated/:labId/screenshots/capture — Run Playwright step-through screenshot capture for an individual lab */
async function handleGeneratedLabScreenshotsCapture(req, res) {
  if (manageRateLimited(req, res)) return;
  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  const onlyMissing = Boolean(body.onlyMissing);
  const onlyStale = Boolean(body.onlyStale);
  const featureIds = Array.isArray(body.featureIds)
    ? body.featureIds.filter((id) => typeof id === "string" && id.trim()).map((id) => id.trim())
    : undefined;
  const mode = typeof body.mode === "string" ? body.mode : "auto";
  try {
    const result = await captureLabScreenshots(GENERATED_LABS_DIR, req.params.labId, {
      onlyMissing,
      onlyStale,
      featureIds,
      mode,
      companionFallback: (info) =>
        capturePlatform.companionFallbackForLab({ ...info, createdBy: req.user?.upn || req.user?.oid || null, ownerKey: ownerOf(req) }),
    });
    return res.status(result.status).json(result.body);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
app.post("/api/lab-builder/generated/:labId/screenshots/capture", handleGeneratedLabScreenshotsCapture);
app.post("/api/generated-labs/:labId/screenshots/capture", handleGeneratedLabScreenshotsCapture);

/** GET /api/lab-builder/generated/:labId/assets/:filename — An image from a generated lab's assets folder */
function handleGeneratedLabAsset(req, res) {
  const filename = req.params.filename ?? req.params.file;
  const asset = resolveGeneratedAsset(GENERATED_LABS_DIR, req.params.labId, filename);
  if (asset.status !== 200) return res.status(asset.status).json({ error: asset.error });
  res.set({ "Content-Type": asset.type, "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff" });
  return res.sendFile(asset.path);
}
app.get("/api/lab-builder/generated/:labId/assets/:filename", handleGeneratedLabAsset);
app.get("/api/generated-labs/:labId/assets/:filename", handleGeneratedLabAsset);
app.get("/api/lab-builder/generated/:labId/assets/*extra", (_req, res) =>
  res.status(400).json({ error: "Invalid asset" }),
);
app.get("/api/generated-labs/:labId/assets/*extra", (_req, res) =>
  res.status(400).json({ error: "Invalid asset" }),
);
/** GET /api/labs — List all available labs with metadata (answered from a short-lived list that is refreshed without blocking the server; see lib/labs.js) */
app.get("/api/labs", async (_req, res) => {
  try {
    res.json({ labs: await listLabs() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** A visitor may have this many PDFs built in a window; a PDF that is ready never counts (see lib/lab-pdf.js). There are 40 labs and each is built once, so the default leaves room to open every one. */
const labPdfRateCheck = createVisitorLimiter({
  windowMs: positiveIntFromEnv(process.env.PORTAL_LAB_PDF_RATE_WINDOW_MS, 10 * 60 * 1000),
  max: positiveIntFromEnv(process.env.PORTAL_LAB_PDF_RATE_MAX, 60),
});

/** GET /api/labs/:id/pdf/status — Is there a walkthrough PDF for this lab, or can one be built now? Never builds one. */
app.get("/api/labs/:id/pdf/status", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const { status, error, ...body } = labPdfs.status(req.params.id);
    return status === 200 ? res.json(body) : res.status(status).json({ error });
  } catch {
    return res.status(500).json({ error: PDF_FAILED });
  }
});

/** GET /api/labs/:id/pdf — Download the lab's walkthrough PDF (made ahead of time, cached, or built on demand) */
app.get("/api/labs/:id/pdf", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  let result;
  try {
    result = await labPdfs.get(req.params.id, {
      allowBuild: () => {
        const rate = labPdfRateCheck(req);
        return rate.allowed
          ? null
          : { status: 429, error: `Too many PDFs were requested in a short time. Try again in ${rate.retryAfterSec} seconds.`, retryAfterSec: rate.retryAfterSec };
      },
    });
  } catch {
    result = { status: 500, error: PDF_FAILED };
  }
  if (result.status !== 200) {
    if (result.retryAfterSec) res.setHeader("Retry-After", String(result.retryAfterSec));
    return res.status(result.status).json({ error: result.error });
  }

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", result.disposition);
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (result.buffer) return res.send(result.buffer);
  // The folder is the root so a hidden folder in the path (a user profile, a cache) never makes the file "not found".
  return res.sendFile(basename(result.file), { root: dirname(result.file), dotfiles: "allow", headers: { "Cache-Control": "private, no-cache" } }, (err) => {
    if (err && !res.headersSent) res.status(404).json({ error: PDF_FAILED });
  });
});

/** GET /api/labs/:id — Get a single lab's full content as HTML */
app.get("/api/labs/:id", (req, res) => {
  if (!isValidLabId(req.params.id)) {
    return res.status(400).json({ error: "Invalid lab id" });
  }
  const content = getLabContent(req.params.id);
  if (!content) return res.status(404).json({ error: "Lab not found" });
  const branding = loadBranding();
  const brandedMarkdown = prependBrandingBanner(content, branding);
  const html = renderLabMarkdown(
    brandedMarkdown,
    (renderedHtml) => rewriteLabHtmlAssetUrls(renderedHtml, req.params.id),
  );
  res.json({ id: req.params.id, html, markdown: brandedMarkdown });
});

/** POST /api/feedback — Store lab section feedback */
app.post("/api/feedback", (req, res) => {
  const labId = String(req.body?.labId ?? "").trim();
  const section = String(req.body?.section ?? "").trim();
  const rating = String(req.body?.rating ?? "").trim().toLowerCase();
  const comment = String(req.body?.comment ?? "").trim();

  if (!labId) return res.status(400).json({ error: "labId is required" });
  if (!isValidLabId(labId)) return res.status(400).json({ error: "Invalid lab id" });
  if (!getLabContent(labId)) return res.status(404).json({ error: "Lab not found" });
  if (!section) return res.status(400).json({ error: "section is required" });
  if (!["up", "down"].includes(rating)) {
    return res.status(400).json({ error: "rating must be 'up' or 'down'" });
  }

  try {
    const entries = loadFeedbackEntries();
    const entry = {
      labId,
      section,
      rating,
      comment,
      timestamp: new Date().toISOString(),
    };
    entries.push(entry);
    saveFeedbackEntries(entries);
    res.status(201).json({ success: true, entry });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** GET /api/feedback/:labId — Return feedback for a single lab */
app.get("/api/feedback/:labId", (req, res) => {
  if (!isValidLabId(req.params.labId)) {
    return res.status(400).json({ error: "Invalid lab id" });
  }
  if (!getLabContent(req.params.labId)) {
    return res.status(404).json({ error: "Lab not found" });
  }
  try {
    const feedback = loadFeedbackEntries().filter((entry) => entry.labId === req.params.labId);
    res.json({ labId: req.params.labId, feedback });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** GET /api/branding — Return current branding configuration */
app.get("/api/branding", (_req, res) => {
  res.json(loadBranding());
});

/** POST /api/branding — Save branding configuration */
app.post("/api/branding", (req, res) => {
  try {
    const payload = sanitizeBrandingPayload(req.body);
    if (!payload.companyName) {
      return res.status(400).json({ error: "companyName is required" });
    }

    const current = loadBranding();
    const branding = saveBranding({
      ...current,
      ...payload,
    });
    res.json(branding);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** POST /api/branding/logo — Upload a branding logo */
app.post("/api/branding/logo", (req, res) => {
  brandingUpload.single("logo")(req, res, (err) => {
    if (err) {
      const isSizeError = err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE";
      const status = isSizeError || err.message.includes("Only PNG") ? 400 : 500;
      res.status(status).json({
        error: isSizeError
          ? "Logo must be 2 MB or smaller."
          : err.message,
      });
      return;
    }

    if (!req.file) {
      res.status(400).json({ error: "Logo file is required." });
      return;
    }

    try {
      const nextFileName = `logo-${Date.now()}${getBrandingLogoExtension(req.file)}`;
      const targetPath = resolve(BRANDING_UPLOADS_DIR, nextFileName);

      writeFileAtomic(targetPath, req.file.buffer);
      const branding = updateBrandingLogo(nextFileName);

      res.json(branding);
    } catch (uploadErr) {
      res.status(500).json({ error: uploadErr.message });
    }
  });
});

/** DELETE /api/branding/logo — Remove the uploaded branding logo */
app.delete("/api/branding/logo", (_req, res) => {
  try {
    const branding = deleteBrandingLogo();
    res.json(branding);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Brand profiles (/api/branding/profiles/*) and per-lab customization (/api/.../:labId/customization)
registerBrandingRoutes(app, { generatedLabsDir: GENERATED_LABS_DIR });

/** GET /api/validate — Run validation against all labs (the answer is reused for 30 seconds; see validateAllLabsCached) */
app.get("/api/validate", (_req, res) => {
  try {
    res.json(validateAllLabsCached());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** GET /api/validate/:labId — Run validation against a single lab */
app.get("/api/validate/:labId", (req, res) => {
  try {
    res.json(validateLab(req.params.labId));
  } catch (err) {
    if (err.message.startsWith("Invalid lab id:")) {
      return res.status(400).json({ error: "Invalid lab id" });
    }
    if (err.message.startsWith("Lab not found:")) {
      return res.status(404).json({ error: "Lab not found" });
    }
    res.status(500).json({ error: err.message });
  }
});

// ── Step validation: check each lab step's claims against Microsoft Learn ───
// Runs as a polled job (see lib/step-validator and docs/step-validation.md).
const stepValidation = createStepValidationService();
const stepValidationRateCheck = createRateLimiter({
  windowMs: positiveIntFromEnv(process.env.STEP_VALIDATION_RATE_WINDOW_MS, 3600000),
  max: positiveIntFromEnv(process.env.STEP_VALIDATION_RATE_MAX, 20),
});

/** POST /api/step-validation — Start a run for the given labs (default: all) */
app.post("/api/step-validation", (req, res) => {
  const rate = stepValidationRateCheck(visitorKey(req));
  if (!rate.allowed) {
    res.setHeader("Retry-After", String(rate.retryAfterSec));
    return res.status(429).json({ error: "Too many step validation runs. Try again later." });
  }
  const labIds = req.body?.labIds;
  if (labIds !== undefined && (!Array.isArray(labIds) || labIds.length > 100 || labIds.some((id) => typeof id !== "string"))) {
    return res.status(400).json({ error: "labIds must be an array of lab ids" });
  }
  try {
    res.status(202).json(stepValidation.start(labIds));
  } catch (err) {
    if (err instanceof JobConflictError) return res.status(409).json({ error: err.message, jobId: err.activeId });
    if (err.code === "invalid") return res.status(400).json({ error: "Invalid lab id" });
    if (err.code === "not-found") return res.status(404).json({ error: "Lab not found" });
    res.status(500).json({ error: err.message });
  }
});

/** GET /api/step-validation/:jobId — Progress and results so far */
app.get("/api/step-validation/:jobId", (req, res) => {
  const job = stepValidation.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: "Step validation run not found" });
  res.json(job);
});

/** DELETE /api/step-validation/:jobId — Cancel a running job */
app.delete("/api/step-validation/:jobId", (req, res) => {
  if (!stepValidation.get(req.params.jobId)) return res.status(404).json({ error: "Step validation run not found" });
  res.json({ cancelled: stepValidation.cancel(req.params.jobId) });
});

/** POST /api/export — Download a ZIP of selected labs */
app.post("/api/export", async (req, res) => {
  let labIds;
  let replacements;
  try {
    labIds = validateRequestedLabIds(req.body?.labs);
    replacements = sanitizeReplacements(req.body?.replacements);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", "attachment; filename=copilot-studio-labs.zip");

  try {
    await exportLabs(labIds, replacements, res);
  } catch (err) {
    if (!res.headersSent) {
      res.status(500).json({ error: err.message });
    }
  }
});

// ── Email recipient allowlist ───────────────────────────────────────────────
// Signed-in users may always email themselves. Admins can optionally allow
// additional recipients via EMAIL_RECIPIENT_ALLOWLIST (comma-separated), where
// each entry is either an exact address (`alice@contoso.com`) or a domain
// suffix (`@contoso.com`). This prevents /api/email from being abused as a
// tenant-authenticated phishing relay.
function parseRecipientAllowlist() {
  return String(process.env.EMAIL_RECIPIENT_ALLOWLIST || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function isRecipientAllowed(addr, selfAddress, allowlist) {
  if (typeof addr !== "string") return false;
  const normalized = addr.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) return false;
  if (selfAddress && normalized === selfAddress.trim().toLowerCase()) return true;
  return allowlist.some((entry) =>
    entry.startsWith("@") ? normalized.endsWith(entry) : normalized === entry,
  );
}

// ── Replacement sanitization ────────────────────────────────────────────────
// `replacements` is applied to every markdown file in the exported ZIP as a
// literal search/replace. Because that ZIP is delivered via tenant-authenticated
// email, an unbounded or URL-bearing replacement value would let an authenticated
// caller inject phishing links or blow up the attachment size. We cap counts and
// lengths and reject values containing URL schemes or bare domains.
const REPLACEMENT_MAX_ENTRIES = 32;
const REPLACEMENT_MAX_KEY_LEN = 128;
const REPLACEMENT_MAX_VALUE_LEN = 256;
const REPLACEMENT_URLISH_RE = /(?:\bhttps?:\/\/|\bwww\.|\b[a-z0-9-]+\.[a-z]{2,}(?:\/|\b))/i;

function sanitizeReplacements(raw) {
  if (raw == null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("replacements must be an object of string key/value pairs.");
  }
  const entries = Object.entries(raw);
  if (entries.length > REPLACEMENT_MAX_ENTRIES) {
    throw new Error(`replacements may contain at most ${REPLACEMENT_MAX_ENTRIES} entries.`);
  }
  const clean = {};
  for (const [key, value] of entries) {
    if (typeof key !== "string" || typeof value !== "string") {
      throw new Error("replacements keys and values must both be strings.");
    }
    if (key.length === 0 || key.length > REPLACEMENT_MAX_KEY_LEN) {
      throw new Error(`replacements keys must be 1–${REPLACEMENT_MAX_KEY_LEN} characters.`);
    }
    if (value.length > REPLACEMENT_MAX_VALUE_LEN) {
      throw new Error(`replacements values must be at most ${REPLACEMENT_MAX_VALUE_LEN} characters.`);
    }
    if (REPLACEMENT_URLISH_RE.test(value)) {
      throw new Error("replacements values may not contain URLs or bare domains.");
    }
    clean[key] = value;
  }
  return clean;
}

// ── Per-user rate limiter for /api/email ────────────────────────────────────
// Small in-memory sliding window. Matches the single-instance model used by the
// in-memory MSAL token cache in lib/auth.js. Configurable via env.
const EMAIL_RATE_WINDOW_MS = Math.max(
  1000,
  parseInt(process.env.EMAIL_RATE_WINDOW_MS || "3600000", 10),
);
const EMAIL_RATE_MAX = Math.max(
  1,
  parseInt(process.env.EMAIL_RATE_MAX || "10", 10),
);
const emailRateHits = new Map();

function checkEmailRateLimit(userKey) {
  const now = Date.now();
  const cutoff = now - EMAIL_RATE_WINDOW_MS;
  const timestamps = (emailRateHits.get(userKey) || []).filter((t) => t > cutoff);
  if (timestamps.length >= EMAIL_RATE_MAX) {
    const retryAfterMs = timestamps[0] + EMAIL_RATE_WINDOW_MS - now;
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000)) };
  }
  timestamps.push(now);
  emailRateHits.set(userKey, timestamps);
  // Opportunistic cleanup so the map doesn't grow unbounded.
  if (emailRateHits.size > 1024) {
    for (const [k, v] of emailRateHits) {
      const kept = v.filter((t) => t > cutoff);
      if (kept.length === 0) emailRateHits.delete(k);
      else emailRateHits.set(k, kept);
    }
  }
  return { allowed: true };
}

/** POST /api/email — Email lab package to allowlisted recipients */
app.post("/api/email", async (req, res) => {
  // Require a known caller: tenant SMTP/Graph credentials must never be reachable by anonymous clients. "Yourself" is the
  // address of the person who made this request (their sign-in), never whichever account last signed in to the portal's
  // Power Platform tools. Only the person at the computer that runs the portal, with sign-in off, falls back to that account.
  let callerAddress = req.user?.upn || null;
  if (!callerAddress && gates.isLocalAdmin(req)) callerAddress = (await getCurrentUser())?.username || null;
  if (!callerAddress) {
    return res.status(401).json({ error: "Authentication required." });
  }

  const rate = checkEmailRateLimit(callerAddress.toLowerCase());
  if (!rate.allowed) {
    res.setHeader("Retry-After", String(rate.retryAfterSec));
    return res.status(429).json({
      error: `Email send rate limit exceeded. Try again in ${rate.retryAfterSec}s.`,
    });
  }

  let labIds;
  let replacements;
  try {
    labIds = validateRequestedLabIds(req.body?.labs);
    replacements = sanitizeReplacements(req.body.replacements);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }

  const requestedTo = Array.isArray(req.body.to)
    ? req.body.to
    : req.body.to
      ? [req.body.to]
      : [];
  const allowlist = parseRecipientAllowlist();
  const recipients = (requestedTo.length ? requestedTo : [callerAddress])
    .filter((addr) => isRecipientAllowed(addr, callerAddress, allowlist));

  if (!recipients.length) {
    return res.status(403).json({
      error:
        "Recipients are restricted. You may only email yourself or addresses on the configured allowlist.",
    });
  }

  try {
    // Build ZIP buffer in memory
    const { PassThrough } = await import("stream");
    const chunks = [];
    const passThrough = new PassThrough();
    passThrough.on("data", (chunk) => chunks.push(chunk));

    await exportLabs(labIds, replacements, passThrough);
    const zipBuffer = Buffer.concat(chunks);

    const allLabs = discoverLabs();
    const selectedLabs = allLabs.filter((l) => labIds.includes(l.id));
    const labList = selectedLabs.map((l) => `<li><strong>${l.title}</strong> — ${l.difficulty}, ${l.time}</li>`).join("\n");

    // Subject and body are templated server-side; the client cannot influence
    // them (only the lab selection and replacements, which flow through the
    // existing lab export pipeline). The active brand profile only supplies
    // validated, escaped text.
    const email = renderLabEmail({ labCount: labIds.length, labListHtml: labList });
    const result = await sendMail({
      to: recipients,
      subject: email.subject,
      html: email.html,
      attachments: [{
        filename: "copilot-studio-labs.zip",
        content: zipBuffer,
        contentType: "application/zip",
      }],
    });

    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** GET /api/config — Return current deployment configuration (non-secret). An administrator gets all of it; anyone else only what the page needs to decide what to show, with no mail host or sender, resource group, app name or storage path. */
app.get("/api/config", (req, res) => {
  if (!gates.isAdmin(req)) {
    const auth = portalAuth();
    return res.json({
      admin: false,
      auth: { enabled: !auth.config.disabled, mode: auth.config.disabled ? "none" : auth.config.mode },
      features: gates.features(),
    });
  }
  return res.json({
    portal: {
      port: PORT,
      nodeVersion: process.version,
    },
    storage: { ...getStorageDiagnostics(), screenshots: getScreenshotLibraryDiagnostics() },
    email: {
      transport: process.env.SMTP_HOST ? "smtp" : process.env.AZURE_TENANT_ID ? "graph" : "none",
      from: process.env.MAIL_FROM || "(not configured)",
      smtpHost: process.env.SMTP_HOST || null,
    },
    azure: {
      tenantId: process.env.AZURE_TENANT_ID ? "configured" : "not set",
      clientId: process.env.AZURE_CLIENT_ID ? "configured" : "not set",
      clientSecret: process.env.AZURE_CLIENT_SECRET ? "configured" : "not set",
    },
    keyVault: getKeyVaultStatus(),
    secretSource: kvResult.source,
    deployment: {
      webAppName: process.env.AZURE_WEBAPP_NAME || null,
      resourceGroup: process.env.AZURE_RESOURCE_GROUP || null,
      mcpEndpoint: process.env.MCP_SERVER_URL || null,
    },
  });
});

/** GET /api/agent-chat/config */
app.get("/api/agent-chat/config", (_req, res) => {
  res.json(loadAgentChatConfig());
});

/** POST /api/agent-chat/config */
app.post("/api/agent-chat/config", (req, res) => {
  const config = saveAgentChatConfig(req.body);
  res.json(config);
});

/** DELETE /api/agent-chat/config */
app.delete("/api/agent-chat/config", (_req, res) => {
  saveAgentChatConfig({ tokenEndpoint: "", agentName: "" });
  res.json({ success: true });
});

// ── Provisioning API Routes ─────────────────────────────────────────────────

/** GET /api/provision/resources — List all lab resource requirements */
app.get("/api/provision/resources", (_req, res) => {
  try {
    res.json({ labs: getAllLabResources() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** GET /api/provision/resources/:labId — Resources for a specific lab */
app.get("/api/provision/resources/:labId", (req, res) => {
  const resources = getLabResources(req.params.labId);
  if (!resources) return res.status(404).json({ error: "Lab not found" });
  res.json(resources);
});

/** GET /api/provision/prerequisites — Check if provisioning prerequisites are met */
app.get("/api/provision/prerequisites", async (_req, res) => {
  try {
    const result = await checkPrerequisites();
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** POST /api/provision/deploy — Deploy Azure resources for selected labs */
app.post("/api/provision/deploy", async (req, res) => {
  const {
    labs: labIds = [],
    location = "eastus",
    baseName = "copilot-labs",
    subscriptionId,
    envVars = {},
  } = req.body;

  if (!labIds.length) return res.status(400).json({ error: "No labs selected" });

  try {
    const job = createProvisionJob({ labIds, location, baseName, subscriptionId });

    void (async () => {
      try {
        const result = await provision({
          labIds,
          location,
          baseName,
          subscriptionId,
          envVars,
          onProgress: (step) => updateProvisionJob(job, step),
        });

        job.result = result;
        job.status = result.failed?.length ? "failed" : "done";
        job.updatedAt = new Date().toISOString();
      } catch (err) {
        updateProvisionJob(job, {
          step: "deployment-error",
          status: "failed",
          detail: err.message,
        });
        job.result = {
          success: [],
          skipped: [],
          failed: [{ step: "deployment-error", error: err.message }],
        };
        job.status = "failed";
        job.updatedAt = new Date().toISOString();
      }
    })();

    res.status(202).json(serializeProvisionJob(job));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** GET /api/provision/progress/:jobId — Current provisioning progress for a job */
app.get("/api/provision/progress/:jobId", (req, res) => {
  const job = provisionJobs.get(req.params.jobId);
  if (!job) return res.status(404).json({ error: "Provisioning job not found" });

  res.json(serializeProvisionJob(job));
});

/** POST /api/provision/destroy — De-provision (delete) Azure resources */
app.post("/api/provision/destroy", async (req, res) => {
  const { baseName = "copilot-labs" } = req.body;

  try {
    const result = await deprovision({
      baseName,
      onProgress: () => {},
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** GET /api/provision/status/:baseName — Check provisioning status */
app.get("/api/provision/status/:baseName", async (req, res) => {
  try {
    const status = await getProvisioningStatus(req.params.baseName);
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Key Vault API Routes ────────────────────────────────────────────────────

/** GET /api/keyvault/status — Key Vault configuration status */
app.get("/api/keyvault/status", (_req, res) => {
  res.json(getKeyVaultStatus());
});

/** POST /api/keyvault/provision — Create a Key Vault */
app.post("/api/keyvault/provision", async (req, res) => {
  const { baseName = "copilot-labs", resourceGroup, location = "eastus" } = req.body;
  if (!resourceGroup) return res.status(400).json({ error: "resourceGroup is required" });

  try {
    const result = await provisionKeyVault({ baseName, resourceGroup, location });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** POST /api/keyvault/sync — Push current env secrets to Key Vault */
app.post("/api/keyvault/sync", async (_req, res) => {
  try {
    const results = await syncSecretsToKeyVault();
    res.json({ results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Power Platform Admin API Routes ─────────────────────────────────────────

/** Who to record for an action: the signed-in person, else (sign-in off, on this computer) the account signed in to the Power Platform tools. */
async function actingUser(req) {
  if (req.user?.upn) return { username: req.user.upn, name: req.user.name || req.user.upn };
  return gates.isLocalAdmin(req) ? getCurrentUser() : null;
}

/** GET /api/pp/auth/status — Check auth status and pending device codes */
app.get("/api/pp/auth/status", async (_req, res) => {
  const user = await getCurrentUser();
  const pending = getPendingDeviceCode();
  res.json({ authenticated: !!user, user, pendingDeviceCode: pending });
});

/** POST /api/pp/auth/logout — Clear cached tokens */
app.post("/api/pp/auth/logout", async (_req, res) => {
  await clearTokens();
  res.json({ success: true });
});

/** GET /api/pp/environments — List all environments (triggers auth if needed) */
app.get("/api/pp/environments", async (_req, res) => {
  try {
    const environments = await listEnvironments();
    res.json({ environments });
  } catch (err) {
    const pending = getPendingDeviceCode();
    if (pending) {
      return res.status(401).json({ authRequired: true, deviceCode: pending });
    }
    res.status(500).json({ error: err.message });
  }
});

/** GET /api/pp/environments/:id — Get environment details */
app.get("/api/pp/environments/:id", async (req, res) => {
  if (!isValidEnvironmentId(req.params.id)) return res.status(400).json({ error: "Invalid environment id." });
  try {
    const env = await getEnvironment(req.params.id);
    res.json(env);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** POST /api/pp/environments — Create a new environment */
app.post("/api/pp/environments", async (req, res) => {
  const { displayName, location, environmentType, currency, language, securityGroupId } = req.body;
  if (!displayName) return res.status(400).json({ error: "displayName is required" });

  try {
    const result = await createEnvironment({
      displayName, location, environmentType, currency, language, securityGroupId,
    });
    res.json({ success: true, environment: result });
  } catch (err) {
    const pending = getPendingDeviceCode();
    if (pending) return res.status(401).json({ authRequired: true, deviceCode: pending });
    res.status(500).json({ error: err.message });
  }
});

/** GET /api/pp/approval-config — Return current approval workflow configuration */
app.get("/api/pp/approval-config", (_req, res) => {
  try {
    res.json(loadApprovalConfig());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** POST /api/pp/approval-config — Save approval workflow configuration */
app.post("/api/pp/approval-config", (req, res) => {
  try {
    const config = saveApprovalConfig(req.body || {});
    res.json(config);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** POST /api/pp/approval-requests — Submit an environment request for approval */
app.post("/api/pp/approval-requests", async (req, res) => {
  const { displayName, location, environmentType, currency, language, securityGroupId } = req.body || {};
  if (!displayName) return res.status(400).json({ error: "displayName is required" });

  try {
    const user = await actingUser(req);
    const portalUrl = process.env.PORTAL_BASE_URL || `${req.protocol}://${req.get("host")}`;
    const requestRecord = await submitRequest({
      displayName,
      location,
      environmentType,
      currency,
      language,
      securityGroupId,
      portalUrl,
      requestedBy: user?.username || "unknown",
      requestedByName: user?.name || user?.username || "",
    });

    res.json({
      success: true,
      request: toPublicApprovalRequest(requestRecord),
      environment: requestRecord.environment || null,
    });
  } catch (err) {
    const pending = getPendingDeviceCode();
    if (pending) return res.status(401).json({ authRequired: true, deviceCode: pending });
    res.status(/required/i.test(err.message) ? 400 : 500).json({ error: err.message });
  }
});

/** GET /api/pp/approval-requests — List approval requests */
app.get("/api/pp/approval-requests", (req, res) => {
  try {
    const requests = listRequests({ status: req.query.status });
    res.json({ requests: requests.map(toPublicApprovalRequest) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** GET /api/pp/approval-requests/:id — Get a single approval request */
app.get("/api/pp/approval-requests/:id", (req, res) => {
  try {
    const requestRecord = getRequest(req.params.id);
    if (!requestRecord) return res.status(404).json({ error: "Approval request not found" });
    res.json({ request: toPublicApprovalRequest(requestRecord) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** POST /api/pp/approval-requests/:id/approve — Approve and provision */
app.post("/api/pp/approval-requests/:id/approve", async (req, res) => {
  try {
    const user = await actingUser(req);
    const requestRecord = await approveRequest(
      req.params.id,
      user?.username || req.body?.decidedBy || "portal-approver",
      req.body?.reason || "",
    );
    res.json({
      success: true,
      request: toPublicApprovalRequest(requestRecord),
      environment: requestRecord.environment || null,
    });
  } catch (err) {
    const pending = getPendingDeviceCode();
    if (pending) return res.status(401).json({ authRequired: true, deviceCode: pending });
    const status = err.message.includes("not found") ? 404 : err.message.includes("Only pending") ? 409 : 500;
    res.status(status).json({ error: err.message });
  }
});

/** POST /api/pp/approval-requests/:id/reject — Reject request */
app.post("/api/pp/approval-requests/:id/reject", async (req, res) => {
  try {
    const user = await actingUser(req);
    const requestRecord = await rejectRequest(
      req.params.id,
      user?.username || req.body?.decidedBy || "portal-approver",
      req.body?.reason || "",
    );
    res.json({ success: true, request: toPublicApprovalRequest(requestRecord) });
  } catch (err) {
    const status = err.message.includes("not found") ? 404 : err.message.includes("Only pending") ? 409 : 500;
    res.status(status).json({ error: err.message });
  }
});

/** GET /api/pp/approval-callback — Convenience callback for actionable links */
app.get("/api/pp/approval-callback", async (req, res) => {
  const { requestId, callbackToken, decision, decidedBy, reason } = req.query;
  const normalizedDecision = String(decision || "").toLowerCase();

  if (!["approved", "rejected"].includes(normalizedDecision)) {
    return res.status(400).send("decision must be approved or rejected.");
  }

  try {
    const requestRecord = getRequest(String(requestId || ""));
    if (!requestRecord) return res.status(404).send("Approval request not found.");
    if (requestRecord.callbackToken !== callbackToken) return res.status(401).send("Invalid callback token.");

    const result = normalizedDecision === "rejected"
      ? await rejectRequest(requestRecord.id, String(decidedBy || "callback"), String(reason || ""))
      : await approveRequest(requestRecord.id, String(decidedBy || "callback"), String(reason || ""));

    // Harden the callback HTML response:
    //   * Every interpolated value is HTML-escaped even though `displayName`
    //     is already validated at write time — defense in depth.
    //   * CSP blocks script execution, inline event handlers, frames, and
    //     network fetches; `style-src 'unsafe-inline'` is scoped narrowly so
    //     the small inline `style=` attributes below still render.
    //   * `X-Content-Type-Options: nosniff` prevents MIME-sniffing this
    //     response into anything but text/html.
    const safeDisplayName = escapeHtml(result.displayName);
    const safeStatus = escapeHtml(result.status);
    const heading = result.status === "rejected" ? "Request rejected" : "Request processed";
    res.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Referrer-Policy", "no-referrer");
    res.type("html").send(`
      <html><body style="font-family: Segoe UI, Arial, sans-serif; padding: 24px;">
        <h2>${escapeHtml(heading)}</h2>
        <p><strong>${safeDisplayName}</strong> is now <strong>${safeStatus}</strong>.</p>
        <p>You can close this window and return to the portal.</p>
      </body></html>
    `);
  } catch (err) {
    const pending = getPendingDeviceCode();
    if (pending) return res.status(401).send("Authentication required in the portal before approving this request.");
    sendServerError(req, res, err, { text: true });
  }
});

/** POST /api/pp/approval-callback — Receive external approval decisions */
app.post("/api/pp/approval-callback", async (req, res) => {
  const { requestId, callbackToken, decision, decidedBy, reason } = req.body || {};
  const normalizedDecision = String(decision || "").toLowerCase();

  if (!requestId || !callbackToken || !normalizedDecision) {
    return res.status(400).json({ error: "requestId, callbackToken, and decision are required" });
  }
  if (!["approved", "rejected"].includes(normalizedDecision)) {
    return res.status(400).json({ error: "decision must be approved or rejected" });
  }

  try {
    const requestRecord = getRequest(requestId);
    if (!requestRecord) return res.status(404).json({ error: "Approval request not found" });
    if (requestRecord.callbackToken !== callbackToken) {
      return res.status(401).json({ error: "Invalid callback token" });
    }

    const result = normalizedDecision === "rejected"
      ? await rejectRequest(requestId, decidedBy || "callback", reason || "")
      : await approveRequest(requestId, decidedBy || "callback", reason || "");

    res.json({ success: true, request: result, environment: result.environment || null });
  } catch (err) {
    // This caller holds only a callback token: the Power Platform sign-in code is never handed to it.
    if (getPendingDeviceCode()) {
      return res.status(401).json({ authRequired: true, error: "A portal administrator must sign in to Power Platform in the portal first." });
    }
    const status = err.message.includes("not found") ? 404 : err.message.includes("Invalid callback token") ? 401 : 500;
    res.status(status).json({ error: err.message });
  }
});

/** DELETE /api/pp/environments/:id — Delete an environment */
app.delete("/api/pp/environments/:id", async (req, res) => {
  if (!isValidEnvironmentId(req.params.id)) return res.status(400).json({ error: "Invalid environment id." });
  try {
    const result = await deleteEnvironment(req.params.id);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** GET /api/pp/secure-score — Get Secure Score */
app.get("/api/pp/secure-score", async (_req, res) => {
  try {
    const score = await getSecureScore();
    res.json(score);
  } catch (err) {
    const pending = getPendingDeviceCode();
    if (pending) return res.status(401).json({ authRequired: true, deviceCode: pending });
    res.status(500).json({ error: err.message });
  }
});

/** GET /api/pp/recommendations — Get security recommendations */
app.get("/api/pp/recommendations", async (_req, res) => {
  try {
    const recommendations = await getRecommendations();
    res.json({ recommendations });
  } catch (err) {
    const pending = getPendingDeviceCode();
    if (pending) return res.status(401).json({ authRequired: true, deviceCode: pending });
    res.status(500).json({ error: err.message });
  }
});

/** POST /api/pp/remediate — Apply a remediation action */
app.post("/api/pp/remediate", async (req, res) => {
  const { recommendationId, action } = req.body;
  if (!recommendationId) return res.status(400).json({ error: "recommendationId is required" });

  try {
    const result = await applyRemediation(recommendationId, action);
    res.json({ success: true, result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** GET /api/pp/tenant-settings — Get tenant settings */
app.get("/api/pp/tenant-settings", async (_req, res) => {
  try {
    const settings = await getTenantSettings();
    res.json(settings);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── SPA fallback ────────────────────────────────────────────────────────────
// A regular expression (not "*") so the catch-all works on Express 4 and 5.
app.get(/.*/, (_req, res) => {
  res.sendFile(resolve(import.meta.dirname, "public", "index.html"));
});

// Body-parser failures (oversized or malformed JSON) answer as JSON, not HTML.
app.use((err, _req, res, next) => {
  if (res.headersSent || !err?.status || err.status < 400 || err.status >= 500) return next(err);
  res.status(err.status).json({
    error: err.type === "entity.too.large" ? "Request body is too large." : "Invalid request body.",
  });
});
// Anything else that reaches here answers with the plain sentence and a request id, never a stack trace.
app.use(serverErrorHandler());

// ── Start ───────────────────────────────────────────────────────────────────
await initBlobPersistence();
ensureBrandingStorage();

// Staged ZIP builds that a crash left behind (a live build keeps its file for far less than an hour).
try {
  const stagingDir = resolve(dataRoot, "tmp");
  for (const name of readdirSync(stagingDir)) {
    const file = join(stagingDir, name);
    if (Date.now() - statSync(file).mtimeMs > 60 * 60 * 1000) rmSync(file, { force: true });
  }
} catch {
  /* no staging folder yet */
}
// Trash from labs deleted just before a stop, and labs whose build never finished (their folders carry a .building marker).
{
  const swept = sweepLabLibrary(GENERATED_LABS_DIR);
  if (swept.trash || swept.unfinished) console.log(`[lab-builder] Cleaned up ${swept.trash} deleted and ${swept.unfinished} unfinished lab folder(s).`);
}

const server = app.listen(PORT, HOST, () => {
  const auth = authConfigSummary();
  console.log(`\n⚡ Dynamic Microsoft Training and Lab Generator Portal running at http://${HOST}:${PORT}`);
  if (auth.mode === "container-apps") {
    console.log(
      `   Auth: enabled, platform sign-in (PORTAL_AUTH_MODE=container-apps; tenant check: ${auth.tenantConfigured ? "on" : "OFF, AZURE_TENANT_ID is not set"}). ` +
      "The X-MS-CLIENT-PRINCIPAL headers are trusted, so this portal must only be reachable through Container Apps built-in authentication.",
    );
  } else {
    console.log(
      `   Auth: ${auth.enabled ? "enabled" : "DISABLED"} ` +
      `(tenant: ${auth.tenantConfigured ? "set" : "MISSING"}, ` +
      `audience: ${auth.audienceConfigured ? "set" : "MISSING"})`,
    );
  }
  if (openMode.state === "open") console.warn(openMode.message);
  const learnNotice = learnSwitchNotice();
  if (learnNotice) console.warn(`[lab-builder] ${learnNotice}`);
  if (getTopicService().startAutoRefresh()) console.log("   Learn topic list: scheduled refresh is on");
  console.log("");
  // Read the labs into the list cache a lab at a time, so the first visit does not stall the portal.
  void warmGeneratedLabList(GENERATED_LABS_DIR);
  // The built-in labs list is read the same way (asynchronously), so the first page load finds it ready.
  refreshLabs().catch(() => {});
});

// Connection limits, set on purpose (Node's defaults are 60 s for headers, 300 s for a whole request, 5 s of keep-alive).
// A slow or stalled client cannot hold a socket for long, and keep-alive outlasts the Azure Container Apps ingress's idle
// timer so the ingress never reuses a connection this side has already closed.
server.headersTimeout = positiveIntFromEnv(process.env.PORTAL_HEADERS_TIMEOUT_MS, 30 * 1000);
server.requestTimeout = positiveIntFromEnv(process.env.PORTAL_REQUEST_TIMEOUT_MS, 5 * 60 * 1000);
server.keepAliveTimeout = positiveIntFromEnv(process.env.PORTAL_KEEPALIVE_TIMEOUT_MS, 65 * 1000);

// A stop signal (a new revision, a scale-in, Ctrl+C): stop taking new connections, save what is waiting for the Blob
// mirror, and exit. The platform waits for its own grace period, so this never hangs: it gives up after 20 seconds.
let shuttingDown = false;
async function shutDown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[portal] ${signal} received: finishing in-flight requests and saving shared files.`);
  const force = setTimeout(() => process.exit(0), 20000);
  force.unref?.();
  server.close();
  server.closeIdleConnections?.();
  try {
    await Promise.allSettled([blobPersistence.flushBlobSyncForShutdown?.({ timeoutMs: 15000 }), exportService.close(), ai.service.stop()]);
  } finally {
    process.exit(0);
  }
}
process.once("SIGTERM", () => void shutDown("SIGTERM"));
process.once("SIGINT", () => void shutDown("SIGINT"));
