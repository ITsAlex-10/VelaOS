/**
 * Vela OS Types
 */

export type ProjectStage = 
  | 'Lead' 
  | 'Pendente' 
  | 'Cliente' 
  | 'Terminado';

export type BillingFrequency =
  | 'weekly'
  | 'biweekly'
  | 'monthly'
  | 'quarterly'
  | 'semiannual'
  | 'annual'
  | 'custom';

export type CustomIntervalUnit = 'days' | 'weeks' | 'months' | 'years';

export interface RecurringBillingConfig {
  enabled: boolean;
  amount: number;
  frequency: BillingFrequency;
  customIntervalValue?: number;
  customIntervalUnit?: CustomIntervalUnit;
  startDate: string; // YYYY-MM-DD
  nextBillingDate: string; // YYYY-MM-DD
  active: boolean;
  cyclesPaid?: number;
}

export interface Payment {
  id: string;
  amount: number;
  date: string;
  saleDate?: string;
  status: 'pending' | 'received';
  type: 'adjudication' | 'final' | 'recurring';
  description?: string;
}

export interface ClientNote {
  id: string;
  content: string;
  date: string;
  author: string;
}

export interface ClientFile {
  id: string;
  name: string;
  size: string;
  date: string;
  type: string;
}

export interface ClientUser {
  id: string;
  name: string;
  email: string;
}

export interface MeetingHostingerLink {
  id: string;
  entityName: string;
  projectName: string;
  url: string;
}

export interface Meeting {
  id: string;
  clientName: string;
  date: string;
  time: string;
  rawDate: string; // ISO format for sorting
  rawEndDate?: string;
  calendarSource?: 'vela' | 'google';
  type: 'Discovery' | 'Proposal' | 'Check-in' | 'Delivery';
  link?: string;
  hostingerLinks?: MeetingHostingerLink[];
}

export interface Proposal {
  id: string;
  title: string;
  value: number;
  date: string;
  acceptedAt?: string;
  status: 'pendente' | 'aceite' | 'rejeitada' | 'expira em breve';
  fileUrl?: string; // Link to the document (e.g., in Google Drive)
  previewUrl?: string; // Optional preview thumbnail
  deadline?: string;
  discountAmount?: number; // Discount in EUR
  discountExpiry?: string; // ISO date
  hasDiscountApplied?: boolean;
  discountType?: 'fixed' | 'percentage';
  discountRawValue?: number;
  billingType?: 'one_time' | 'recurring';
  recurringFrequency?: BillingFrequency;
  customIntervalValue?: number;
  customIntervalUnit?: CustomIntervalUnit;
}

export type SocialMediaPlatform = 'Instagram' | 'Facebook' | 'TikTok' | 'YouTube';

export type PaidTrafficPlatform = 'Google Ads' | 'Meta Ads';

export interface WebsiteProjectLinks {
  hostinger?: string;
  googleAiStudio?: string;
  github?: string;
}

export interface WebsiteFormConfig {
  enabled: boolean;
  formKey: string;
  formName?: string;
  recipientEmail: string;
  emailSubject?: string;
  allowText: boolean;
  allowImages: boolean;
  allowPdfs: boolean;
  redirectUrl?: string;
  updatedAt?: string;
}

export interface Client {
  id: string;
  name: string;
  logo?: string;
  contactName: string;
  email: string;
  dashboardEmail?: string; // Email empowered to access dashboard
  phone?: string;
  serviceType: string;
  websiteLinks?: WebsiteProjectLinks;
  websiteFormConfig?: WebsiteFormConfig;
  socialMediaPlatforms?: SocialMediaPlatform[];
  paidTrafficPlatforms?: PaidTrafficPlatform[];
  totalValue: number;
  receivedAmount: number;
  saleDate?: string;
  status: ProjectStage;
  lastInteraction: string;
  nextAction?: string;
  payments: Payment[];
  notes: ClientNote[];
  files: ClientFile[];
  proposal?: Proposal;
  clientDriveFolderId?: string;
  driveFolderId?: string;
  chatSpaceId?: string;
  hasDashboardAccess?: boolean;
  clientUsers?: ClientUser[];
  clientEmails?: string[];
  clientType?: 'individual' | 'empresarial';
  nif?: string;
  fiscalAddress?: string;
  proposalFileUrl?: string;
  proposalFileName?: string;
  associatedMeetingId?: string;
  associatedMeetingIds?: string[];
  parentClientId?: string;
  recurringBilling?: RecurringBillingConfig;
  projectRemoved?: boolean;
  isNewProject?: boolean;
  projectStartDate?: string;
  projectEndDate?: string;
}

export interface Activity {
  id: string;
  type: 'payment' | 'proposal' | 'meeting' | 'file' | 'project';
  description: string;
  timestamp: string;
  clientName: string;
}

export interface DashboardStats {
  totalSales: number;
  totalReceived: number;
  pendingRevenue: number;
  activeClients: number;
  activeProjects: number;
  meetingsThisWeek: number;
}
