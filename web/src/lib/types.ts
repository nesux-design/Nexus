export type NavSection =
  | "chat"
  | "agent"
  | "discover"
  | "library"
  | "automate"
  | "studio"
  | "lab"
  | "terminal"
  | "connect"
  | "settings";

export type ChatMode = "chat" | "big_brain" | "deeper_search" | "deep_research" | "council" | "terminal";
export type ResponseStyle = "normal" | "concise" | "explanatory" | "formal" | "developer" | "study";
export type EffortLevel = "low" | "medium" | "high" | "xhigh";
export type SpeedMode = "standard" | "fast" | "ultrafast";

export interface SourceItem {
  title?: string;
  url?: string;
  snippet?: string;
}

export interface TerminalStepTrace {
  command: string;
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  durationMs?: number;
  runtime?: "browser" | "cloud";
}

export interface ThinkingStep {
  title?: string;
  detail?: string;
  status?: string;
  durationMs?: number;
  connector?: string;
  tool?: string;
  tag?: string;
  raw?: string;
  terminal?: TerminalStepTrace;
}

export interface CouncilAgent {
  role?: string;
  label?: string;
  model?: string;
  perspective?: string;
}

export interface ActionCardItem {
  id?: string;
  name?: string;
  category?: string;
  price?: string;
  address?: string;
  foundOn?: string;
  rating?: number;
  mapsUrl?: string;
  osmUrl?: string;
  url?: string;
  stores?: { store: string; url: string }[];
  highlights?: string[];
  pros?: string[];
  cons?: string[];
}

export interface ActionCardData {
  id?: string;
  type?: string;
  title?: string;
  location?: string;
  budgetTip?: string;
  verifiedOverview?: string;
  guideUrl?: string;
  items?: ActionCardItem[];
}

export interface ClarifyQuestion {
  id?: string;
  question: string;
  options: string[];
}

export interface FlashcardItem {
  front: string;
  back: string;
  hint?: string;
}

export interface QuizQuestion {
  question: string;
  options: string[];
  answer?: number;
  correctIndex?: number;
  explanation?: string;
}

export interface NextActionItem {
  label: string;
  action: string;
  format?: string;
}

export interface VariantItem {
  style: string;
  label: string;
  model: string;
  text: string;
}

export interface ArtifactPayload {
  id?: string;
  title: string;
  kind: "html" | "code" | "svg" | "markdown" | "diff";
  language?: string;
  content?: string;
  url?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  streaming?: boolean;
  model?: string;
  intent?: string;
  latencyMs?: number;
  searchPerformed?: boolean;
  sources?: SourceItem[];
  relatedQuestions?: string[];
  nextActions?: NextActionItem[];
  thinkingSteps?: ThinkingStep[];
  thinkingText?: string;
  agents?: CouncilAgent[];
  disagreements?: string[];
  keyTakeaways?: string[];
  confidence?: number;
  card?: ActionCardData;
  clarify?: ClarifyQuestion[];
  flashcards?: FlashcardItem[];
  quiz?: QuizQuestion[];
  artifact?: ArtifactPayload;
  downloadUrl?: string;
  fileName?: string;
  sizeBytes?: number;
  mediaUrl?: string;
  authorizeUrl?: string;
  mcpConnector?: string;
  mcpConnectorName?: string;
  mcpLastError?: string;
  mcpConfirm?: {
    connector: string;
    connectorName?: string;
    tool: string;
    arguments?: Record<string, any>;
    risk?: string;
  };
  telegramCard?: TelegramActionCardData;
  connectorVisual?: ConnectorVisualData;
  imageUrl?: string;
  imageMimeType?: string;
  imageProvider?: string;
  attachedImage?: string;
  attachedFileName?: string;
  attachedFileSize?: number;
  attachedMimeType?: string;
  invokedTitle?: string;
  activeSkill?: { id: string; name: string };
  diff?: string;
  diffStats?: { additions: number; deletions: number };
  variants?: VariantItem[];
  activeVariant?: number;
  feedback?: "up" | "down";
  userPrompt?: string;
  verificationTrace?: any;
  memoriesUsed?: number;
  memoryPreview?: string[];
  enginesUsed?: string[];
  premiumOffer?: { reason: string; limitType?: string };
  speedMode?: SpeedMode;
  orchestrator?: boolean;
  terminalApproval?: {
    command: string;
    reason: string;
    goal: string;
    history: Array<{ command: string; stdout: string; stderr: string; exitCode: number }>;
    runtime: "browser" | "cloud";
  };
  terminalImages?: Array<{ name: string; dataUrl: string }>;
  terminalFiles?: Array<{ name: string; path: string; size: number; content?: string }>;
  photos?: RealPhotoItem[];
}

export interface ConnectorVisualSection {
  id: string;
  label: string;
  kind: "pills" | "kv" | "binding";
  items?: Array<{ label: string; state?: "on" | "off" | "info" }>;
  rows?: Array<{ key: string; value: string; target?: string }>;
}

export interface ConnectorVisualEntity {
  id: string;
  title: string;
  subtitle?: string;
  url?: string | null;
  metaDots?: Array<{ label: string; value: string; state?: "on" | "off" | "info" }>;
  sections?: ConnectorVisualSection[];
}

export interface ConnectorVisualData {
  connector: string;
  connectorName: string;
  tool?: string;
  dashboardUrl?: string | null;
  totalEntities?: number;
  sharedSummary?: { count: number; label: string; items: string[] } | null;
  cards: ConnectorVisualEntity[];
  flowNodes?: Array<{ id: string; kind: "entry" | "primary" | "resource" | "service" | "shared"; title: string; subtitle?: string }>;
}

export interface TelegramCandidate {
  id: string | number;
  title: string;
  username?: string;
  phoneLast4?: string;
  type?: string;
  aliases?: string[];
  confidence?: number;
  reason?: string;
}

export interface TelegramActionCardData {
  mode: "confirm_send" | "disambiguate" | "friends_list" | "messages_view" | "not_found" | "connect_required";
  pendingAction?: "send_message" | "read_messages";
  query?: string;
  searchQuery?: string;
  title: string;
  subtitle?: string;
  messageText?: string;
  chatId?: string | number;
  selectedContact?: TelegramCandidate;
  candidates?: TelegramCandidate[];
  contacts?: TelegramCandidate[];
  messages?: Array<{ id?: number | string; sender: string; text: string; out?: boolean; hasMedia?: boolean; date?: string | number | null }>;
}

export interface RealPhotoItem {
  id?: string;
  thumbnail?: string;
  medium?: string;
  full?: string;
  hd?: string;
  description?: string;
  user?: string;
  pageUrl?: string;
  width?: number;
  height?: number;
  source?: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt?: string;
  messageCount?: number;
  messages?: any[];
}

export interface QuotaSummary {
  plan?: string;
  isPremium?: boolean;
  isVerifiedAdmin?: boolean;
  unlimited?: boolean;
  role?: string;
  rolling5h?: { used: number; limit: number; remaining: number; percentUsed?: number; resetsInSeconds?: number; unlimited?: boolean };
  weekly?: { used: number; limit: number; remaining: number; percentUsed?: number; unlimited?: boolean };
  credits?: { used: number; monthlyAllowance: number; bonusCredits: number; totalAvailable: number; remaining: number; unlimited?: boolean };
  entitlements?: {
    speedModes?: string[];
    thinkingLevels?: string[];
    orchestrator?: boolean;
    parallelTasks?: number;
    monthlyTopupCapInr?: number;
    crossProjectMemory?: boolean;
    autoVerifyApps?: boolean;
    byokEnabled?: boolean;
    bankedResets?: number;
    [key: string]: any;
  };
  plans?: Array<{
    id: string;
    name: string;
    priceMonthlyInr: number;
    priceYearlyInr: number;
    rolling5hMessages: number;
    weeklyMessages: number;
    monthlyCredits: number;
    savingsPercent?: number;
    marketBenchmark?: string;
    entitlements?: Record<string, any>;
  }>;
}

export interface CapabilityItem {
  id: string;
  category: string;
  title: string;
  description: string;
  creditCost?: number;
  risk?: string;
  autoExecutable?: boolean;
  params?: Record<string, string>;
  example?: Record<string, any>;
}

export interface ClientCredentials {
  userId: string;
  apiKey: string;
  adminToken: string;
}

export interface AuthUser {
  id: string;
  email: string | null;
  emailVerified: boolean;
  displayName: string;
  avatarUrl: string | null;
  bio?: string;
  providers: string[];
  hasPassword: boolean;
  plan?: string;
  isPremium?: boolean;
  createdAt?: number | null;
  lastLoginAt?: number | null;
}

export interface AuthSession {
  id: string;
  provider: string;
  deviceLabel: string;
  createdAt: number;
  lastActiveAt: number;
  expiresAt: number;
  isCurrent?: boolean;
}

export interface AuthConfig {
  emailPassword: boolean;
  emailVerify?: boolean;
  emailProvider?: string | null;
  google: boolean;
  github: boolean;
  emailReset: boolean;
  supabase: boolean;
  guestAllowed: boolean;
  minPasswordLength: number;
}

export type ToastFn = (msg: string, kind?: "info" | "ok" | "err") => void;
