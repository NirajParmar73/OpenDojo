// server/database/schema.ts
import { check, index, pgTable, uniqueIndex, type AnyPgColumn } from 'drizzle-orm/pg-core'
import { relations, sql } from 'drizzle-orm'
import type { EventAdditionalFee, EventAnswer, EventAttendee, EventConsent, EventFormSettings, EventGuestProfile, EventPrices, EventRegistrationForm, EventRegistrationFormSnapshot } from '../../shared/types/events'
import type { AdditionalFeeType, CollectionAllocation, PaymentFeeItem } from '../../shared/types/finance'
import { defaultEventFormSettings } from '../../shared/types/events'

// ---------- TABLE DEFINITIONS (all tables first) ----------

// Organizations
export const organizations = pgTable('organizations', (t) => ({
  id: t.serial('id').primaryKey(),
  name: t.text().notNull(),
  slug: t.text().notNull().unique(),
  subscriptionPlan: t.text('subscription_plan').notNull().default('free'),
  subscriptionStatus: t.text('subscription_status').notNull().default('free'),
  billingPeriod: t.text('billing_period'),
  trialStartedAt: t.timestamp('trial_started_at', { withTimezone: true }),
  trialEndsAt: t.timestamp('trial_ends_at', { withTimezone: true }),
  subscriptionStartedAt: t.timestamp('subscription_started_at', { withTimezone: true }),
  subscriptionEndsAt: t.timestamp('subscription_ends_at', { withTimezone: true }),
  cancelAtPeriodEnd: t.boolean('cancel_at_period_end').notNull().default(false),
  paymentProvider: t.text('payment_provider'),
  providerCustomerId: t.text('provider_customer_id'),
  providerSubscriptionId: t.text('provider_subscription_id'),
  logo: t.text(),
  currency: t.text().default('USD'),
  autoGrantStudentPortalAccess: t.boolean('auto_grant_student_portal_access').notNull().default(true),
  createdAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// Users
export const users = pgTable('users', (t) => ({
  id: t.serial('id').primaryKey(),
  name: t.text().notNull(),
  email: t.text().notNull().unique(),
  passwordHash: t.text().notNull(),
  role: t.text().notNull().default('member'),
  status: t.text({ enum: ['active', 'inactive', 'archived'] }).notNull().default('active'),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }),
  avatar: t.text(),
  danDegree: t.text(),
  certificateUrl: t.text(),
  emailVerifiedAt: t.timestamp('email_verified_at', { withTimezone: true }),
  address: t.text(),
  city: t.text(),
  stateProvince: t.text('state_province'),
  country: t.text(),
  countryCode: t.varchar('country_code', { length: 2 }),
  subdivisionCode: t.text('subdivision_code'),
  postalCode: t.text('postal_code'),
  createdAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// Hierarchy Levels
export const hierarchyLevels = pgTable('hierarchy_levels', (t) => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  name: t.text().notNull(),
  order: t.integer('order').notNull(),
  createdAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// Hierarchy Nodes
export const hierarchyNodes = pgTable('hierarchy_nodes', (t) => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  levelId: t.integer('level_id').references(() => hierarchyLevels.id, { onDelete: 'cascade' }).notNull(),
  parentId: t.integer('parent_id').references((): AnyPgColumn => hierarchyNodes.id, { onDelete: 'cascade' }),
  name: t.text().notNull(),
  countryCode: t.varchar('country_code', { length: 2 }),
  subdivisionCode: t.text('subdivision_code'),
  postalCode: t.text('postal_code'),
  createdAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// Dojos
export const dojos = pgTable('dojos', (t) => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  nodeId: t.integer('node_id').references(() => hierarchyNodes.id, { onDelete: 'cascade' }).notNull(),
  name: t.text().notNull(),
  address: t.text(),
  city: t.text(),
  stateProvince: t.text('state_province'),
  country: t.text(),
  countryCode: t.varchar('country_code', { length: 2 }),
  subdivisionCode: t.text('subdivision_code'),
  postalCode: t.text('postal_code'),
  phone: t.text(),
  email: t.text(),
  defaultFeePlanId: t.integer('default_fee_plan_id').references((): AnyPgColumn => feePlans.id, { onDelete: 'set null' }),
  createdAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// Belt Systems
export const beltSystems = pgTable('belt_systems', (t) => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  programId: t.integer('program_id').references(() => organizationPrograms.id, { onDelete: 'set null' }),
  name: t.text().notNull().default('Default Belt System'),
  createdAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// Belt Ranks
export const beltRanks = pgTable('belt_ranks', (t) => ({
  id: t.serial('id').primaryKey(),
  systemId: t.integer('system_id').references(() => beltSystems.id, { onDelete: 'cascade' }).notNull(),
  name: t.text().notNull(),
  level: t.text().notNull(),
  order: t.integer('order').notNull(),
  type: t.text({ enum: ['kyu', 'dan'] }).notNull(),
  danNumber: t.integer('dan_number'),
  color: t.text(),
  description: t.text(),
  createdAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// Students
export const students = pgTable('students', (t) => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  dojoId: t.integer('dojo_id').references(() => dojos.id, { onDelete: 'set null' }),
  firstName: t.text().notNull(),
  lastName: t.text().notNull(),
  email: t.text(),
  phone: t.text(),
  membershipNumber: t.text('membership_number'),
  dateOfBirth: t.timestamp({ withTimezone: true }),
  gender: t.text({ enum: ['male', 'female', 'other'] }),
  address: t.text(),
  city: t.text(),
  stateProvince: t.text('state_province'),
  country: t.text(),
  countryCode: t.varchar('country_code', { length: 2 }),
  subdivisionCode: t.text('subdivision_code'),
  postalCode: t.text('postal_code'),
  emergencyContact: t.text(),
  emergencyPhone: t.text(),
  medicalNotes: t.text(),
  status: t.text().default('active'),
  avatar: t.text(),
  programId: t.integer('program_id').references(() => organizationPrograms.id, { onDelete: 'set null' }),
  currentBeltRankId: t.integer('current_belt_rank_id').references(() => beltRanks.id),
  joinedAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  createdAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// Student Gradings
export const studentGradings = pgTable('student_gradings', (t) => ({
  id: t.serial('id').primaryKey(),
  studentId: t.integer('student_id').references(() => students.id, { onDelete: 'cascade' }).notNull(),
  beltRankId: t.integer('belt_rank_id').references(() => beltRanks.id, { onDelete: 'cascade' }).notNull(),
  awardedDate: t.timestamp({ withTimezone: true }).notNull(),
  examiner: t.text(),
  certificateNumber: t.text('certificate_number'),
  certificateUrl: t.text(),
  notes: t.text(),
  createdAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// Guardians
export const guardians = pgTable('guardians', (t) => ({
  id: t.serial('id').primaryKey(),
  studentId: t.integer('student_id').references(() => students.id, { onDelete: 'cascade' }).notNull(),
  name: t.text().notNull(),
  relationship: t.text().notNull(),
  phone: t.text(),
  email: t.text(),
  address: t.text(),
  city: t.text(),
  stateProvince: t.text('state_province'),
  country: t.text(),
  countryCode: t.varchar('country_code', { length: 2 }),
  subdivisionCode: t.text('subdivision_code'),
  postalCode: t.text('postal_code'),
  createdAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// Assignments
export const assignments = pgTable('assignments', (t) => ({
  id: t.serial('id').primaryKey(),
  userId: t.integer('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  role: t.text({ enum: ['owner', 'admin', 'country_head', 'state_head', 'district_head', 'city_head', 'zone_head', 'dojo_head', 'instructor', 'member'] }).notNull(),
  scopeType: t.text({ enum: ['node', 'dojo'] }).notNull(),
  scopeId: t.integer('scope_id').notNull(),
  startDate: t.timestamp({ withTimezone: true }),
  endDate: t.timestamp({ withTimezone: true }),
  createdAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// Dojo Schedules
export const dojoSchedules = pgTable('dojo_schedules', (t) => ({
  id: t.serial('id').primaryKey(),
  dojoId: t.integer('dojo_id').references(() => dojos.id, { onDelete: 'cascade' }).notNull(),
  dayOfWeek: t.integer('day_of_week').notNull(),
  startTime: t.text().notNull(),
  endTime: t.text().notNull(),
  name: t.text(),
  programId: t.integer('program_id').references(() => organizationPrograms.id, { onDelete: 'set null' }),
  instructorId: t.integer('instructor_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// Class Sessions
export const classSessions = pgTable('class_sessions', (t) => ({
  id: t.serial('id').primaryKey(),
  dojoId: t.integer('dojo_id').references(() => dojos.id, { onDelete: 'cascade' }).notNull(),
  scheduleId: t.integer('schedule_id').references(() => dojoSchedules.id, { onDelete: 'set null' }),
  date: t.timestamp({ withTimezone: true }).notNull(),
  startTime: t.text().notNull(),
  endTime: t.text().notNull(),
  instructorId: t.integer('instructor_id').references(() => users.id, { onDelete: 'set null' }),
  name: t.text(),
  programId: t.integer('program_id').references(() => organizationPrograms.id, { onDelete: 'set null' }),
  createdAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// Attendance
export const attendance = pgTable('attendance', (t) => ({
  id: t.serial('id').primaryKey(),
  sessionId: t.integer('session_id').references(() => classSessions.id, { onDelete: 'cascade' }).notNull(),
  studentId: t.integer('student_id').references(() => students.id, { onDelete: 'cascade' }).notNull(),
  status: t.text({ enum: ['present', 'absent', 'late', 'excused'] }).default('present'),
  notes: t.text(),
  createdAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// External governing bodies are tenant-owned directory records. They do not
// grant the external organization access to this tenant's data.
export const governingBodies = pgTable('governing_bodies', (t) => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  name: t.text().notNull(),
  level: t.text({ enum: ['international', 'national', 'state', 'district', 'city', 'local', 'other'] }).notNull().default('other'),
  country: t.text(), website: t.text(), contactName: t.text('contact_name'), contactEmail: t.text('contact_email'), contactPhone: t.text('contact_phone'), notes: t.text(),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// An exam is owned by the dojo running it; each candidate gets an immutable
// fee snapshot on their attempt, rather than a reusable student payment.
export const gradingExams = pgTable('grading_exams', (t) => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  dojoId: t.integer('dojo_id').references(() => dojos.id, { onDelete: 'cascade' }).notNull(),
  name: t.text().notNull(),
  scheduledAt: t.timestamp('scheduled_at', { withTimezone: true }).notNull(),
  registrationDeadline: t.timestamp('registration_deadline', { withTimezone: true }),
  feeAmount: t.integer('fee_amount').notNull().default(0),
  paymentTiming: t.text('payment_timing', { enum: ['registration', 'exam_day'] }).notNull().default('exam_day'),
  status: t.text({ enum: ['draft', 'open', 'completed', 'cancelled'] }).notNull().default('draft'),
  notes: t.text(),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

export const gradingExamAttempts = pgTable('grading_exam_attempts', (t) => ({
  id: t.serial('id').primaryKey(), examId: t.integer('exam_id').references(() => gradingExams.id, { onDelete: 'cascade' }).notNull(),
  studentId: t.integer('student_id').references(() => students.id, { onDelete: 'cascade' }).notNull(),
  targetBeltRankId: t.integer('target_belt_rank_id').references(() => beltRanks.id, { onDelete: 'set null' }),
  attendanceStatus: t.text('attendance_status', { enum: ['registered', 'confirmed', 'appeared', 'absent', 'withdrawn'] }).notNull().default('registered'),
  result: t.text({ enum: ['pending', 'passed', 'failed'] }).notNull().default('pending'), feeAmount: t.integer('fee_amount').notNull().default(0),
  paymentStatus: t.text('payment_status', { enum: ['pending', 'paid', 'waived', 'refunded'] }).notNull().default('pending'),
  paymentMethod: t.text('payment_method', { enum: ['cash', 'bank_transfer', 'card', 'other'] }), paymentReference: t.text('payment_reference'),
  paidAt: t.timestamp('paid_at', { withTimezone: true }), waiverReason: t.text('waiver_reason'), notes: t.text(),
  gradingId: t.integer('grading_id').references(() => studentGradings.id, { onDelete: 'set null' }),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(), updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}), table => [
  uniqueIndex('grading_exam_attempt_student_unique').on(table.examId, table.studentId),
])

// A syllabus is the stable identity for one target rank and scope. Published
// versions are immutable; students remain pinned to the version they started.
export const syllabi = pgTable('syllabi', (t) => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  beltSystemId: t.integer('belt_system_id').references(() => beltSystems.id, { onDelete: 'cascade' }).notNull(),
  targetBeltRankId: t.integer('target_belt_rank_id').references(() => beltRanks.id, { onDelete: 'cascade' }).notNull(),
  scopeType: t.text('scope_type', { enum: ['organization', 'node', 'dojo'] }).notNull().default('organization'),
  scopeId: t.integer('scope_id'),
  title: t.text().notNull(),
  createdBy: t.integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}), table => [
  index('syllabi_org_rank_scope_idx').on(table.organizationId, table.targetBeltRankId, table.scopeType, table.scopeId),
])

export const syllabusVersions = pgTable('syllabus_versions', (t) => ({
  id: t.serial('id').primaryKey(),
  syllabusId: t.integer('syllabus_id').references(() => syllabi.id, { onDelete: 'cascade' }).notNull(),
  version: t.integer().notNull(),
  status: t.text({ enum: ['draft', 'published', 'archived'] }).notNull().default('draft'),
  inheritPrevious: t.boolean('inherit_previous').notNull().default(true),
  parentVersionId: t.integer('parent_version_id').references((): AnyPgColumn => syllabusVersions.id, { onDelete: 'set null' }),
  publishedAt: t.timestamp('published_at', { withTimezone: true }),
  publishedBy: t.integer('published_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}), table => [
  uniqueIndex('syllabus_versions_number_unique').on(table.syllabusId, table.version),
])

export const syllabusSections = pgTable('syllabus_sections', (t) => ({
  id: t.serial('id').primaryKey(),
  versionId: t.integer('version_id').references(() => syllabusVersions.id, { onDelete: 'cascade' }).notNull(),
  name: t.text().notNull(),
  description: t.text(),
  order: t.integer().notNull().default(1),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

export const syllabusItems = pgTable('syllabus_items', (t) => ({
  id: t.serial('id').primaryKey(),
  sectionId: t.integer('section_id').references(() => syllabusSections.id, { onDelete: 'cascade' }).notNull(),
  name: t.text().notNull(),
  description: t.text(),
  required: t.boolean().notNull().default(true),
  order: t.integer().notNull().default(1),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

export const studentSyllabusAssignments = pgTable('student_syllabus_assignments', (t) => ({
  id: t.serial('id').primaryKey(),
  studentId: t.integer('student_id').references(() => students.id, { onDelete: 'cascade' }).notNull(),
  versionId: t.integer('version_id').references(() => syllabusVersions.id, { onDelete: 'restrict' }).notNull(),
  targetBeltRankId: t.integer('target_belt_rank_id').references(() => beltRanks.id, { onDelete: 'restrict' }).notNull(),
  status: t.text({ enum: ['in_progress', 'eligible', 'completed'] }).notNull().default('in_progress'),
  assignedAt: t.timestamp('assigned_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  completedAt: t.timestamp('completed_at', { withTimezone: true }),
}), table => [
  uniqueIndex('student_syllabus_target_unique').on(table.studentId, table.targetBeltRankId),
])

export const studentSyllabusAssessments = pgTable('student_syllabus_assessments', (t) => ({
  id: t.serial('id').primaryKey(),
  assignmentId: t.integer('assignment_id').references(() => studentSyllabusAssignments.id, { onDelete: 'cascade' }).notNull(),
  itemId: t.integer('item_id').references(() => syllabusItems.id, { onDelete: 'restrict' }).notNull(),
  status: t.text({ enum: ['not_ready', 'ready'] }).notNull().default('not_ready'),
  notes: t.text(),
  assessedBy: t.integer('assessed_by').references(() => users.id, { onDelete: 'set null' }),
  assessedAt: t.timestamp('assessed_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}), table => [
  uniqueIndex('student_syllabus_item_unique').on(table.assignmentId, table.itemId),
])

export const emailVerificationTokens = pgTable('email_verification_tokens', (t) => ({
  id: t.serial('id').primaryKey(),
  userId: t.integer('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull().unique(),
  tokenHash: t.text('token_hash').notNull(),
  expiresAt: t.timestamp('expires_at', { withTimezone: true }).notNull(),
  sentAt: t.timestamp('sent_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
}))

// Per-user completion state for the role-specific getting-started guide.
// Operational steps can still be completed automatically in the UI; this table
// records review steps that cannot be inferred safely from other records.
export const onboardingProgress = pgTable('onboarding_progress', (t) => ({
  id: t.serial('id').primaryKey(),
  userId: t.integer('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  stepKey: t.text('step_key').notNull(),
  completedAt: t.timestamp('completed_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
}), table => [
  uniqueIndex('onboarding_progress_user_step_unique').on(table.userId, table.stepKey),
])

// Platform-owned records deliberately do not belong to a customer organization.
// They remain available after a tenant is permanently deleted.
export const platformAuditLogs = pgTable('platform_audit_logs', (t) => ({
  id: t.serial('id').primaryKey(),
  actorUserId: t.integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  action: t.text().notNull(),
  organizationId: t.integer('organization_id'),
  organizationName: t.text('organization_name').notNull(),
  details: t.text(),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
}))

// Portal accounts are intentionally separate from staff users. They are created
// by an administrator and each one is permanently linked to one student.
export const studentPortalAccounts = pgTable('student_portal_accounts', (t) => ({
  id: t.serial('id').primaryKey(),
  studentId: t.integer('student_id').references(() => students.id, { onDelete: 'cascade' }).notNull().unique(),
  username: t.text().notNull().unique(),
  passwordHash: t.text('password_hash').notNull(),
  isActive: t.integer('is_active').notNull().default(1),
  mustChangePassword: t.boolean('must_change_password').notNull().default(true),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// Each browser installation gets its own Web Push subscription. Endpoints are
// globally unique and are reassigned when a shared device signs in as another
// student, preventing notifications from leaking between portal accounts.
export const studentPushSubscriptions = pgTable('student_push_subscriptions', (t) => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  studentId: t.integer('student_id').references(() => students.id, { onDelete: 'cascade' }).notNull(),
  endpoint: t.text().notNull().unique(),
  p256dh: t.text().notNull(),
  auth: t.text().notNull(),
  userAgent: t.text('user_agent'),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}), table => ({
  recipient: index('student_push_subscriptions_recipient_idx').on(table.organizationId, table.studentId),
}))

// Fee reminders are materialized per student and billing period so they can be
// read, resurfaced on a cadence, and resolved independently of the ledger.
// The fee ledger remains the source of truth for the outstanding amount.
export const studentNotifications = pgTable('student_notifications', (t) => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  studentId: t.integer('student_id').references(() => students.id, { onDelete: 'cascade' }).notNull(),
  assignmentId: t.integer('assignment_id').references(() => studentFeeAssignments.id, { onDelete: 'cascade' }).notNull(),
  type: t.text({ enum: ['fee_overdue'] }).notNull().default('fee_overdue'),
  billingPeriod: t.text('billing_period').notNull(),
  title: t.text().notNull(),
  message: t.text().notNull(),
  outstandingAmount: t.integer('outstanding_amount').notNull(),
  actionUrl: t.text('action_url').notNull().default('/portal?tab=fees'),
  readAt: t.timestamp('read_at', { withTimezone: true }),
  resolvedAt: t.timestamp('resolved_at', { withTimezone: true }),
  lastRemindedAt: t.timestamp('last_reminded_at', { withTimezone: true }).notNull(),
  nextReminderAt: t.timestamp('next_reminder_at', { withTimezone: true }).notNull(),
  reminderCount: t.integer('reminder_count').notNull().default(1),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}), table => ({
  periodRecipient: uniqueIndex('student_notifications_period_recipient_idx').on(table.studentId, table.assignmentId, table.billingPeriod),
  inbox: index('student_notifications_inbox_idx').on(table.organizationId, table.studentId, table.resolvedAt),
}))

// Announcements are queried by organization/dojo rather than copied to every
// student. Per-student read receipts keep publishing inexpensive.
export const announcements = pgTable('announcements', (t) => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  dojoId: t.integer('dojo_id').references(() => dojos.id, { onDelete: 'cascade' }),
  // A hierarchy node targets every dojo below that territory. Both audience
  // columns being null means the entire organization.
  scopeNodeId: t.integer('scope_node_id').references(() => hierarchyNodes.id, { onDelete: 'cascade' }),
  title: t.text().notNull(),
  message: t.text().notNull(),
  severity: t.text({ enum: ['info', 'success', 'warning', 'urgent'] }).notNull().default('info'),
  publishedAt: t.timestamp('published_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  expiresAt: t.timestamp('expires_at', { withTimezone: true }),
  pushSentAt: t.timestamp('push_sent_at', { withTimezone: true }),
  createdBy: t.integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}), table => ({
  audience: index('announcements_audience_idx').on(table.organizationId, table.dojoId, table.scopeNodeId, table.publishedAt),
}))

export const announcementReads = pgTable('announcement_reads', (t) => ({
  id: t.serial('id').primaryKey(),
  announcementId: t.integer('announcement_id').references(() => announcements.id, { onDelete: 'cascade' }).notNull(),
  studentId: t.integer('student_id').references(() => students.id, { onDelete: 'cascade' }).notNull(),
  readAt: t.timestamp('read_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
}), table => ({
  recipient: uniqueIndex('announcement_reads_recipient_idx').on(table.announcementId, table.studentId),
}))

// Immutable organization activity trail. Scope makes every event visible only
// to owners or staff responsible for the relevant hierarchy territory / dojo.
export const auditLogs = pgTable('audit_logs', (t) => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  actorUserId: t.integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  action: t.text().notNull(),
  entityType: t.text('entity_type').notNull(),
  entityId: t.integer('entity_id'),
  targetLabel: t.text('target_label').notNull(),
  scopeType: t.text('scope_type', { enum: ['organization', 'node', 'dojo'] }).notNull(),
  scopeId: t.integer('scope_id'),
  details: t.text(),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
}))

export const tournaments = pgTable('tournaments', (t) => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  name: t.text().notNull(),
  level: t.text().notNull(),
  venue: t.text(),
  startDate: t.timestamp('start_date', { withTimezone: true }).notNull(),
  endDate: t.timestamp('end_date', { withTimezone: true }),
  ageCutoffDate: t.timestamp('age_cutoff_date', { withTimezone: true }),
  participantListTitle: t.text('participant_list_title').notNull().default(''),
  coachName: t.text('coach_name').notNull().default(''),
  registrationToken: t.text('registration_token').unique(),
  registrationEnabled: t.boolean('registration_enabled').notNull().default(true),
  dojoIds: t.jsonb('dojo_ids').$type<number[]>().notNull().default([]),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// A public registration is a tournament participant, not a student admission.
export const tournamentParticipants = pgTable('tournament_participants', t => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  tournamentId: t.integer('tournament_id').references(() => tournaments.id, { onDelete: 'cascade' }).notNull(),
  studentId: t.integer('student_id').references(() => students.id, { onDelete: 'set null' }),
  fullName: t.text('full_name').notNull(),
  dateOfBirth: t.text('date_of_birth').notNull(),
  gender: t.text({ enum: ['M', 'F'] }).notNull(),
  weightKg: t.real('weight_kg').notNull(),
  belt: t.text().notNull(),
  ageCategory: t.text('age_category').notNull(),
  requestKey: t.text('request_key').notNull(),
  identityKey: t.text('identity_key').notNull(),
  consentAt: t.timestamp('consent_at', { withTimezone: true }).notNull(),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}), table => [
  uniqueIndex('tournament_participant_request_unique').on(table.tournamentId, table.requestKey),
  uniqueIndex('tournament_participant_identity_unique').on(table.tournamentId, table.identityKey),
])

// Category, event, and result are intentionally free-form so each organization
// can follow its own competition rules.
export const studentAchievements = pgTable('student_achievements', (t) => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  studentId: t.integer('student_id').references(() => students.id, { onDelete: 'cascade' }),
  participantId: t.integer('participant_id').references(() => tournamentParticipants.id, { onDelete: 'cascade' }),
  tournamentId: t.integer('tournament_id').references(() => tournaments.id, { onDelete: 'set null' }),
  tournamentName: t.text('tournament_name').notNull(),
  tournamentLevel: t.text('tournament_level').notNull(),
  venue: t.text(),
  startDate: t.timestamp('start_date', { withTimezone: true }).notNull(),
  endDate: t.timestamp('end_date', { withTimezone: true }),
  eventType: t.text('event_type'),
  beltDivision: t.text('belt_division').default('colour'),
  ageCategory: t.text('age_category'),
  weightCategory: t.text('weight_category'),
  result: t.text(),
  placeSecured: t.integer('place_secured'),
  medalType: t.text('medal_type'),
  medalsWon: t.integer('medals_won').notNull().default(0),
  certificateUrl: t.text('certificate_url'),
  notes: t.text(),
  createdBy: t.integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

export const affiliations = pgTable('affiliations', (t) => ({
  id: t.serial('id').primaryKey(), organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  governingBodyId: t.integer('governing_body_id').references(() => governingBodies.id, { onDelete: 'cascade' }).notNull(),
  scopeType: t.text('scope_type', { enum: ['organization', 'node', 'dojo'] }).notNull(), scopeId: t.integer('scope_id'),
  relationshipType: t.text('relationship_type', { enum: ['parent_affiliation', 'membership', 'recognition', 'license', 'accreditation'] }).notNull(), membershipNumber: t.text('membership_number'),
  status: t.text({ enum: ['pending', 'active', 'expired', 'suspended'] }).notNull().default('pending'),
  startedAt: t.timestamp('started_at', { withTimezone: true }), expiresAt: t.timestamp('expires_at', { withTimezone: true }), renewalDueAt: t.timestamp('renewal_due_at', { withTimezone: true }),
  feeAmount: t.integer('fee_amount'), feeFrequency: t.text('fee_frequency', { enum: ['one_time', 'monthly', 'quarterly', 'annual'] }), documentUrl: t.text('document_url'), notes: t.text(),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(), updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

export const expenses = pgTable('expenses', (t) => ({
  id: t.serial('id').primaryKey(), organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  affiliationId: t.integer('affiliation_id').references(() => affiliations.id, { onDelete: 'set null' }), scopeType: t.text('scope_type', { enum: ['organization', 'node', 'dojo'] }).notNull(), scopeId: t.integer('scope_id'),
  category: t.text().notNull(), payee: t.text(), description: t.text().notNull(), invoiceNumber: t.text('invoice_number'), amount: t.integer().notNull(), taxAmount: t.integer('tax_amount').notNull().default(0),
  incurredAt: t.timestamp('incurred_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(), dueAt: t.timestamp('due_at', { withTimezone: true }), paidAt: t.timestamp('paid_at', { withTimezone: true }), paymentMethod: t.text('payment_method'), paymentReference: t.text('payment_reference'),
  status: t.text({ enum: ['draft', 'due', 'partially_paid', 'paid', 'overdue', 'cancelled'] }).notNull().default('due'), receiptUrl: t.text('receipt_url'), notes: t.text(), createdBy: t.integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(), updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// Programs are tenant-owned so an organization can teach multiple arts/styles.
export const organizationPrograms = pgTable('organization_programs', (t) => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  martialArt: t.text('martial_art').notNull(),
  style: t.text().notNull(),
  displayName: t.text('display_name').notNull(),
  isPrimary: t.integer('is_primary').notNull().default(0),
  isActive: t.integer('is_active').notNull().default(1),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

export const studentProgramEnrollments = pgTable('student_program_enrollments', (t) => ({
  id: t.serial('id').primaryKey(),
  studentId: t.integer('student_id').references(() => students.id, { onDelete: 'cascade' }).notNull(),
  programId: t.integer('program_id').references(() => organizationPrograms.id, { onDelete: 'restrict' }).notNull(),
  dojoId: t.integer('dojo_id').references((): AnyPgColumn => dojos.id, { onDelete: 'set null' }),
  instructorId: t.integer('instructor_id').references(() => users.id, { onDelete: 'set null' }),
  startDate: t.timestamp('start_date', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  endDate: t.timestamp('end_date', { withTimezone: true }),
  status: t.text({ enum: ['active', 'completed', 'cancelled'] }).notNull().default('active'),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

export const instructorQualifications = pgTable('instructor_qualifications', (t) => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  userId: t.integer('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  programId: t.integer('program_id').references(() => organizationPrograms.id, { onDelete: 'set null' }),
  qualification: t.text().notNull(),
  issuer: t.text(),
  certificateNumber: t.text('certificate_number'),
  expiresAt: t.timestamp('expires_at', { withTimezone: true }),
  certificateUrl: t.text('certificate_url'),
  notes: t.text(),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

export const dojoInstructors = pgTable('dojo_instructors', (t) => ({
  id: t.serial('id').primaryKey(),
  dojoId: t.integer('dojo_id').references(() => dojos.id, { onDelete: 'cascade' }).notNull(),
  userId: t.integer('user_id').references(() => users.id, { onDelete: 'cascade' }).notNull(),
  programId: t.integer('program_id').references(() => organizationPrograms.id, { onDelete: 'set null' }),
  isPrimary: t.integer('is_primary').notNull().default(0),
  isActive: t.integer('is_active').notNull().default(1),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// ---------- RELATIONS (all relations after all tables) ----------


















// ---------- Fee Plans ----------
export const feePlans = pgTable('fee_plans', (t) => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  name: t.text().notNull(),
  category: t.text().$type<AdditionalFeeType>().notNull().default('tuition'),
  amount: t.integer('amount').notNull(), // in smallest currency unit (e.g., paisa for INR)
  frequency: t.text({ enum: ['monthly', 'quarterly', 'half-annually', 'annual', 'one-time'] }).default('monthly'),
  dojoId: t.integer('dojo_id').references(() => dojos.id, { onDelete: 'set null' }),
  // When set, this plan applies to every dojo below this hierarchy node.
  // Both scopeNodeId and dojoId being null means organization-wide.
  scopeNodeId: t.integer('scope_node_id').references(() => hierarchyNodes.id, { onDelete: 'set null' }),
  description: t.text(),
  isActive: t.integer('is_active').default(1),
  createdAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// ---------- Student Fee Assignments ----------
export const studentFeeAssignments = pgTable('student_fee_assignments', (t) => ({
  id: t.serial('id').primaryKey(),
  studentId: t.integer('student_id').references(() => students.id, { onDelete: 'cascade' }).notNull(),
  feePlanId: t.integer('fee_plan_id').references(() => feePlans.id, { onDelete: 'cascade' }).notNull(),
  programEnrollmentId: t.integer('program_enrollment_id').references(() => studentProgramEnrollments.id, { onDelete: 'set null' }),
  startDate: t.timestamp({ withTimezone: true }).notNull(),
  endDate: t.timestamp({ withTimezone: true }),
  dueDay: t.integer('due_day').default(1), // day of month (1-28)
  discount: t.integer('discount').default(0), // discount amount in same currency unit
  discountReason: t.text('discount_reason'),
  status: t.text({ enum: ['active', 'expired', 'cancelled'] }).default('active'),
  createdAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// Dated tuition holidays. Territory access is derived from the student's
// current dojo so hierarchy managers cannot manage students outside their scope.
export const studentFeePauses = pgTable('student_fee_pauses', (t) => ({
  id: t.serial('id').primaryKey(),
  studentId: t.integer('student_id').references(() => students.id, { onDelete: 'cascade' }).notNull(),
  startDate: t.timestamp('start_date', { withTimezone: true }).notNull(),
  endDate: t.timestamp('end_date', { withTimezone: true }),
  reason: t.text().notNull(),
  createdBy: t.integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// ---------- Payments ----------
export const payments = pgTable('payments', (t) => ({
  id: t.serial('id').primaryKey(),
  studentId: t.integer('student_id').references(() => students.id, { onDelete: 'cascade' }).notNull(),
  assignmentId: t.integer('assignment_id').references(() => studentFeeAssignments.id, { onDelete: 'set null' }),
  programEnrollmentId: t.integer('program_enrollment_id').references(() => studentProgramEnrollments.id, { onDelete: 'set null' }),
  amount: t.integer('amount').notNull(),
  // The total received can include one-off charges. Keep the tuition portion
  // separate so add-ons never reduce the recurring fee-plan balance.
  tuitionAmount: t.integer('tuition_amount'),
  feeItems: t.jsonb('fee_items').$type<PaymentFeeItem[]>().notNull().default([]),
  collectionId: t.integer('collection_id').references((): AnyPgColumn => feeCollections.id, { onDelete: 'no action' }),
  gradingAttemptId: t.integer('grading_attempt_id').references(() => gradingExamAttempts.id, { onDelete: 'set null' }),
  discountAmount: t.integer('discount_amount').notNull().default(0),
  paymentDate: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  billingPeriod: t.text('billing_period'), // YYYY-MM start month; coverage range comes from the assigned fee plan
  method: t.text({ enum: ['cash', 'bank_transfer', 'card', 'other'] }).default('cash'),
  referenceNumber: t.text(),
  receiptNumber: t.text().notNull(),
  notes: t.text(),
  createdAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// Refunds are immutable reversal records. The original payment remains intact
// so receipts, audit history, and gross collection totals are never rewritten.
export const paymentRefunds = pgTable('payment_refunds', (t) => ({
  id: t.serial('id').primaryKey(),
  paymentId: t.integer('payment_id').references(() => payments.id, { onDelete: 'cascade' }).notNull(),
  amount: t.integer('amount').notNull(),
  tuitionAmount: t.integer('tuition_amount').notNull().default(0),
  refundNumber: t.text('refund_number').notNull().unique(),
  refundedAt: t.timestamp('refunded_at', { withTimezone: true }).notNull(),
  method: t.text({ enum: ['cash', 'bank_transfer', 'card', 'other'] }).notNull(),
  referenceNumber: t.text('reference_number'),
  reason: t.text().notNull(),
  status: t.text({ enum: ['pending', 'completed', 'failed'] }).notNull().default('completed'),
  createdBy: t.integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
}), table => [
  check('payment_refunds_amount_positive', sql`${table.amount} > 0`),
  check('payment_refunds_tuition_amount_valid', sql`${table.tuitionAmount} >= 0 AND ${table.tuitionAmount} <= ${table.amount}`),
  check('payment_refunds_status_valid', sql`${table.status} IN ('pending', 'completed', 'failed')`),
  check('payment_refunds_method_valid', sql`${table.method} IN ('cash', 'bank_transfer', 'card', 'other')`),
  index('payment_refunds_payment_id_idx').on(table.paymentId),
  index('payment_refunds_refunded_at_idx').on(table.refundedAt),
])

// ---------- Relations for Financial Tables ----------



// ---------- Documents ----------
export const documents = pgTable('documents', (t) => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  studentId: t.integer('student_id').references(() => students.id, { onDelete: 'cascade' }),
  userId: t.integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
  documentType: t.text().notNull(), // e.g. 'national_id', 'passport', 'driving_license', 'voter_registration', 'other'
  documentNumber: t.text(),
  fileUrl: t.text().notNull(),
  issuedDate: t.timestamp({ withTimezone: true }),
  expiryDate: t.timestamp({ withTimezone: true }),
  notes: t.text(),
  createdAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp({ withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}))

// ---------- Admissions ----------
export const admissionForms = pgTable('admission_forms', (t) => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  title: t.text().notNull().default('Student admission application'),
  introduction: t.text().notNull().default('Complete this form to apply for admission.'),
  physicalCopyInstructions: t.text('physical_copy_instructions').notNull().default('Download, print, sign, and submit this form to the organization.'),
  privacyNotice: t.text('privacy_notice').notNull().default('Your information will be used to process this admission application.'),
  consentText: t.text('consent_text').notNull().default('I confirm that the information provided is accurate and consent to its use for admission processing.'),
  isPublished: t.boolean('is_published').notNull().default(false),
  requirePhysicalCopy: t.boolean('require_physical_copy').notNull().default(true),
  existingRegistrationTitle: t.text('existing_registration_title').notNull().default('Existing student registration'),
  existingRegistrationIntroduction: t.text('existing_registration_introduction').notNull().default('Already train with us? Complete this form so we can add your existing membership to OpenDojos.'),
  existingRegistrationConsentText: t.text('existing_registration_consent_text').notNull().default('I confirm that I am an existing student of this organization and that the information provided is accurate.'),
  isExistingRegistrationPublished: t.boolean('is_existing_registration_published').notNull().default(false),
  updatedBy: t.integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: t.timestamp('created_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}), table => [
  uniqueIndex('admission_forms_organization_id_unique').on(table.organizationId),
])

export const admissionApplications = pgTable('admission_applications', (t) => ({
  id: t.serial('id').primaryKey(),
  organizationId: t.integer('organization_id').references(() => organizations.id, { onDelete: 'cascade' }).notNull(),
  dojoId: t.integer('dojo_id').references(() => dojos.id, { onDelete: 'restrict' }).notNull(),
  programId: t.integer('program_id').references(() => organizationPrograms.id, { onDelete: 'set null' }),
  referenceNumber: t.text('reference_number').notNull(),
  accessTokenHash: t.varchar('access_token_hash', { length: 64 }).notNull(),
  status: t.text({ enum: ['submitted', 'under_review', 'physical_received', 'approved', 'rejected'] }).notNull().default('submitted'),
  applicationType: t.text('application_type', { enum: ['new', 'existing'] }).notNull().default('new'),
  firstName: t.text('first_name').notNull(),
  lastName: t.text('last_name').notNull(),
  email: t.text().notNull(),
  phone: t.text().notNull(),
  dateOfBirth: t.timestamp('date_of_birth', { withTimezone: true }).notNull(),
  gender: t.text({ enum: ['male', 'female', 'other'] }),
  address: t.text(),
  city: t.text(),
  stateProvince: t.text('state_province'),
  country: t.text(),
  postalCode: t.text('postal_code'),
  emergencyContact: t.text('emergency_contact').notNull(),
  emergencyPhone: t.text('emergency_phone').notNull(),
  medicalNotes: t.text('medical_notes'),
  guardianName: t.text('guardian_name'),
  guardianRelationship: t.text('guardian_relationship'),
  guardianPhone: t.text('guardian_phone'),
  guardianEmail: t.text('guardian_email'),
  previousExperience: t.text('previous_experience'),
  preferredStartDate: t.timestamp('preferred_start_date', { withTimezone: true }),
  originalJoinedAt: t.timestamp('original_joined_at', { withTimezone: true }),
  currentBeltRankId: t.integer('current_belt_rank_id').references(() => beltRanks.id, { onDelete: 'set null' }),
  currentBeltAwardedAt: t.timestamp('current_belt_awarded_at', { withTimezone: true }),
  membershipNumber: t.text('membership_number'),
  photoPath: t.text('photo_path').notNull(),
  consentAcceptedAt: t.timestamp('consent_accepted_at', { withTimezone: true }).notNull(),
  formSnapshot: t.jsonb('form_snapshot').$type<Record<string, unknown>>().notNull(),
  physicalCopyReceivedAt: t.timestamp('physical_copy_received_at', { withTimezone: true }),
  physicalCopyReceivedBy: t.integer('physical_copy_received_by').references(() => users.id, { onDelete: 'set null' }),
  reviewedAt: t.timestamp('reviewed_at', { withTimezone: true }),
  reviewedBy: t.integer('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
  internalNotes: t.text('internal_notes'),
  rejectionReason: t.text('rejection_reason'),
  resultingStudentId: t.integer('resulting_student_id').references(() => students.id, { onDelete: 'set null' }),
  submittedAt: t.timestamp('submitted_at', { withTimezone: true }).$defaultFn(() => new Date()).notNull(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).$defaultFn(() => new Date()).$onUpdate(() => new Date()).notNull(),
}), table => [
  uniqueIndex('admission_applications_reference_unique').on(table.referenceNumber),
  uniqueIndex('admission_applications_access_token_hash_unique').on(table.accessTokenHash),
  uniqueIndex('admission_applications_resulting_student_unique').on(table.resultingStudentId),
  index('admission_applications_organization_status_idx').on(table.organizationId, table.status),
  index('admission_applications_dojo_id_idx').on(table.dojoId),
])

// ---------- Relations ----------

// ---------- RELATIONS (declared after every table for complete inference) ----------

export const organizationsRelations = relations(organizations, ({ many }) => ({
  users: many(users),
  hierarchyLevels: many(hierarchyLevels),
  hierarchyNodes: many(hierarchyNodes),
  dojos: many(dojos),
  students: many(students),
  auditLogs: many(auditLogs),
  notifications: many(studentNotifications),
  announcements: many(announcements),
  pushSubscriptions: many(studentPushSubscriptions),
  admissionForms: many(admissionForms),
  admissionApplications: many(admissionApplications),
}))

export const admissionFormsRelations = relations(admissionForms, ({ one }) => ({
  organization: one(organizations, { fields: [admissionForms.organizationId], references: [organizations.id] }),
  editor: one(users, { fields: [admissionForms.updatedBy], references: [users.id] }),
}))

export const admissionApplicationsRelations = relations(admissionApplications, ({ one }) => ({
  organization: one(organizations, { fields: [admissionApplications.organizationId], references: [organizations.id] }),
  dojo: one(dojos, { fields: [admissionApplications.dojoId], references: [dojos.id] }),
  program: one(organizationPrograms, { fields: [admissionApplications.programId], references: [organizationPrograms.id] }),
  currentBeltRank: one(beltRanks, { fields: [admissionApplications.currentBeltRankId], references: [beltRanks.id] }),
  reviewer: one(users, { fields: [admissionApplications.reviewedBy], references: [users.id], relationName: 'admissionReviewer' }),
  physicalCopyReceiver: one(users, { fields: [admissionApplications.physicalCopyReceivedBy], references: [users.id], relationName: 'admissionPhysicalCopyReceiver' }),
  resultingStudent: one(students, { fields: [admissionApplications.resultingStudentId], references: [students.id] }),
}))

export const hierarchyLevelsRelations = relations(hierarchyLevels, ({ many }) => ({
  nodes: many(hierarchyNodes),
}))

export const hierarchyNodesRelations = relations(hierarchyNodes, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [hierarchyNodes.organizationId],
    references: [organizations.id],
  }),
  level: one(hierarchyLevels, {
    fields: [hierarchyNodes.levelId],
    references: [hierarchyLevels.id],
  }),
  parent: one(hierarchyNodes, {
    fields: [hierarchyNodes.parentId],
    references: [hierarchyNodes.id],
  }),
  children: many(hierarchyNodes, { relationName: 'children' }),
  dojos: many(dojos),
}))

export const usersRelations = relations(users, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [users.organizationId],
    references: [organizations.id],
  }),
  assignments: many(assignments),
  auditLogs: many(auditLogs),
  paymentRefunds: many(paymentRefunds),
  announcements: many(announcements),
  reviewedAdmissionApplications: many(admissionApplications, { relationName: 'admissionReviewer' }),
  receivedAdmissionPhysicalCopies: many(admissionApplications, { relationName: 'admissionPhysicalCopyReceiver' }),
}))

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  organization: one(organizations, { fields: [auditLogs.organizationId], references: [organizations.id] }),
  actor: one(users, { fields: [auditLogs.actorUserId], references: [users.id] }),
}))

export const assignmentsRelations = relations(assignments, ({ one }) => ({
  user: one(users, {
    fields: [assignments.userId],
    references: [users.id],
  }),
}))

export const beltSystemsRelations = relations(beltSystems, ({ many }) => ({
  ranks: many(beltRanks),
}))

export const beltRanksRelations = relations(beltRanks, ({ one }) => ({
  system: one(beltSystems, {
    fields: [beltRanks.systemId],
    references: [beltSystems.id],
  }),
}))

export const studentsRelations = relations(students, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [students.organizationId],
    references: [organizations.id],
  }),
  dojo: one(dojos, {
    fields: [students.dojoId],
    references: [dojos.id],
  }),
  program: one(organizationPrograms, {
    fields: [students.programId],
    references: [organizationPrograms.id],
  }),
  currentBeltRank: one(beltRanks, {
    fields: [students.currentBeltRankId],
    references: [beltRanks.id],
  }),
  guardians: many(guardians),
  gradings: many(studentGradings),
  gradingExamAttempts: many(gradingExamAttempts),
  achievements: many(studentAchievements),
  attendance: many(attendance),
  documents: many(documents),
  portalAccounts: many(studentPortalAccounts),
  notifications: many(studentNotifications),
  announcementReads: many(announcementReads),
  feePauses: many(studentFeePauses),
  pushSubscriptions: many(studentPushSubscriptions),
}))

export const studentGradingsRelations = relations(studentGradings, ({ one }) => ({
  student: one(students, {
    fields: [studentGradings.studentId],
    references: [students.id],
  }),
  beltRank: one(beltRanks, {
    fields: [studentGradings.beltRankId],
    references: [beltRanks.id],
  }),
}))

export const gradingExamsRelations = relations(gradingExams, ({ one, many }) => ({
  dojo: one(dojos, { fields: [gradingExams.dojoId], references: [dojos.id] }),
  organization: one(organizations, { fields: [gradingExams.organizationId], references: [organizations.id] }),
  attempts: many(gradingExamAttempts),
}))

export const gradingExamAttemptsRelations = relations(gradingExamAttempts, ({ one, many }) => ({
  exam: one(gradingExams, { fields: [gradingExamAttempts.examId], references: [gradingExams.id] }),
  student: one(students, { fields: [gradingExamAttempts.studentId], references: [students.id] }),
  targetBeltRank: one(beltRanks, { fields: [gradingExamAttempts.targetBeltRankId], references: [beltRanks.id] }),
  grading: one(studentGradings, { fields: [gradingExamAttempts.gradingId], references: [studentGradings.id] }),
  payments: many(payments),
}))

export const syllabiRelations = relations(syllabi, ({ one, many }) => ({
  organization: one(organizations, { fields: [syllabi.organizationId], references: [organizations.id] }),
  beltSystem: one(beltSystems, { fields: [syllabi.beltSystemId], references: [beltSystems.id] }),
  targetBeltRank: one(beltRanks, { fields: [syllabi.targetBeltRankId], references: [beltRanks.id] }),
  versions: many(syllabusVersions),
}))

export const syllabusVersionsRelations = relations(syllabusVersions, ({ one, many }) => ({
  syllabus: one(syllabi, { fields: [syllabusVersions.syllabusId], references: [syllabi.id] }),
  sections: many(syllabusSections),
  assignments: many(studentSyllabusAssignments),
}))

export const syllabusSectionsRelations = relations(syllabusSections, ({ one, many }) => ({
  version: one(syllabusVersions, { fields: [syllabusSections.versionId], references: [syllabusVersions.id] }),
  items: many(syllabusItems),
}))

export const syllabusItemsRelations = relations(syllabusItems, ({ one, many }) => ({
  section: one(syllabusSections, { fields: [syllabusItems.sectionId], references: [syllabusSections.id] }),
  assessments: many(studentSyllabusAssessments),
}))

export const studentSyllabusAssignmentsRelations = relations(studentSyllabusAssignments, ({ one, many }) => ({
  student: one(students, { fields: [studentSyllabusAssignments.studentId], references: [students.id] }),
  version: one(syllabusVersions, { fields: [studentSyllabusAssignments.versionId], references: [syllabusVersions.id] }),
  targetBeltRank: one(beltRanks, { fields: [studentSyllabusAssignments.targetBeltRankId], references: [beltRanks.id] }),
  assessments: many(studentSyllabusAssessments),
}))

export const studentSyllabusAssessmentsRelations = relations(studentSyllabusAssessments, ({ one }) => ({
  assignment: one(studentSyllabusAssignments, { fields: [studentSyllabusAssessments.assignmentId], references: [studentSyllabusAssignments.id] }),
  item: one(syllabusItems, { fields: [studentSyllabusAssessments.itemId], references: [syllabusItems.id] }),
  assessor: one(users, { fields: [studentSyllabusAssessments.assessedBy], references: [users.id] }),
}))

export const guardiansRelations = relations(guardians, ({ one }) => ({
  student: one(students, {
    fields: [guardians.studentId],
    references: [students.id],
  }),
}))

export const dojosRelations = relations(dojos, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [dojos.organizationId],
    references: [organizations.id],
  }),
  node: one(hierarchyNodes, {
    fields: [dojos.nodeId],
    references: [hierarchyNodes.id],
  }),
  students: many(students),
  schedules: many(dojoSchedules),
  classSessions: many(classSessions),
}))

export const dojoSchedulesRelations = relations(dojoSchedules, ({ one }) => ({
  dojo: one(dojos, {
    fields: [dojoSchedules.dojoId],
    references: [dojos.id],
  }),
  instructor: one(users, {
    fields: [dojoSchedules.instructorId],
    references: [users.id],
  }),
}))

export const classSessionsRelations = relations(classSessions, ({ one, many }) => ({
  dojo: one(dojos, {
    fields: [classSessions.dojoId],
    references: [dojos.id],
  }),
  schedule: one(dojoSchedules, {
    fields: [classSessions.scheduleId],
    references: [dojoSchedules.id],
  }),
  instructor: one(users, {
    fields: [classSessions.instructorId],
    references: [users.id],
  }),
  attendance: many(attendance),
}))

export const attendanceRelations = relations(attendance, ({ one }) => ({
  session: one(classSessions, {
    fields: [attendance.sessionId],
    references: [classSessions.id],
  }),
  student: one(students, {
    fields: [attendance.studentId],
    references: [students.id],
  }),
}))

export const feePlansRelations = relations(feePlans, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [feePlans.organizationId],
    references: [organizations.id],
  }),
  dojo: one(dojos, {
    fields: [feePlans.dojoId],
    references: [dojos.id],
  }),
  scopeNode: one(hierarchyNodes, {
    fields: [feePlans.scopeNodeId],
    references: [hierarchyNodes.id],
  }),
  assignments: many(studentFeeAssignments),
}))

export const studentFeeAssignmentsRelations = relations(studentFeeAssignments, ({ one, many }) => ({
  student: one(students, {
    fields: [studentFeeAssignments.studentId],
    references: [students.id],
  }),
  feePlan: one(feePlans, {
    fields: [studentFeeAssignments.feePlanId],
    references: [feePlans.id],
  }),
  programEnrollment: one(studentProgramEnrollments, { fields: [studentFeeAssignments.programEnrollmentId], references: [studentProgramEnrollments.id] }),
  payments: many(payments),
}))

export const studentFeePausesRelations = relations(studentFeePauses, ({ one }) => ({
  student: one(students, {
    fields: [studentFeePauses.studentId],
    references: [students.id],
  }),
  creator: one(users, {
    fields: [studentFeePauses.createdBy],
    references: [users.id],
  }),
}))

export const paymentsRelations = relations(payments, ({ one, many }) => ({
  gradingAttempt: one(gradingExamAttempts, { fields: [payments.gradingAttemptId], references: [gradingExamAttempts.id] }),
  student: one(students, {
    fields: [payments.studentId],
    references: [students.id],
  }),
  assignment: one(studentFeeAssignments, {
    fields: [payments.assignmentId],
    references: [studentFeeAssignments.id],
  }),
  programEnrollment: one(studentProgramEnrollments, {
    fields: [payments.programEnrollmentId],
    references: [studentProgramEnrollments.id],
  }),
  refunds: many(paymentRefunds),
}))

export const paymentRefundsRelations = relations(paymentRefunds, ({ one }) => ({
  payment: one(payments, {
    fields: [paymentRefunds.paymentId],
    references: [payments.id],
  }),
  creator: one(users, {
    fields: [paymentRefunds.createdBy],
    references: [users.id],
  }),
}))

export const documentsRelations = relations(documents, ({ one }) => ({
  organization: one(organizations, {
    fields: [documents.organizationId],
    references: [organizations.id],
  }),
  student: one(students, {
    fields: [documents.studentId],
    references: [students.id],
  }),
  user: one(users, {
    fields: [documents.userId],
    references: [users.id],
  }),
}))

export const studentProgramEnrollmentsRelations = relations(studentProgramEnrollments, ({ one }) => ({
  student: one(students, { fields: [studentProgramEnrollments.studentId], references: [students.id] }),
  program: one(organizationPrograms, { fields: [studentProgramEnrollments.programId], references: [organizationPrograms.id] }),
  dojo: one(dojos, { fields: [studentProgramEnrollments.dojoId], references: [dojos.id] }),
  instructor: one(users, { fields: [studentProgramEnrollments.instructorId], references: [users.id] }),
}))

export const studentPortalAccountsRelations = relations(studentPortalAccounts, ({ one }) => ({
  student: one(students, { fields: [studentPortalAccounts.studentId], references: [students.id] }),
}))

export const studentPushSubscriptionsRelations = relations(studentPushSubscriptions, ({ one }) => ({
  organization: one(organizations, { fields: [studentPushSubscriptions.organizationId], references: [organizations.id] }),
  student: one(students, { fields: [studentPushSubscriptions.studentId], references: [students.id] }),
}))

export const studentNotificationsRelations = relations(studentNotifications, ({ one }) => ({
  organization: one(organizations, { fields: [studentNotifications.organizationId], references: [organizations.id] }),
  student: one(students, { fields: [studentNotifications.studentId], references: [students.id] }),
  assignment: one(studentFeeAssignments, { fields: [studentNotifications.assignmentId], references: [studentFeeAssignments.id] }),
}))

export const announcementsRelations = relations(announcements, ({ one, many }) => ({
  organization: one(organizations, { fields: [announcements.organizationId], references: [organizations.id] }),
  dojo: one(dojos, { fields: [announcements.dojoId], references: [dojos.id] }),
  scopeNode: one(hierarchyNodes, { fields: [announcements.scopeNodeId], references: [hierarchyNodes.id] }),
  creator: one(users, { fields: [announcements.createdBy], references: [users.id] }),
  reads: many(announcementReads),
}))

export const announcementReadsRelations = relations(announcementReads, ({ one }) => ({
  announcement: one(announcements, { fields: [announcementReads.announcementId], references: [announcements.id] }),
  student: one(students, { fields: [announcementReads.studentId], references: [students.id] }),
}))

export const studentAchievementsRelations = relations(studentAchievements, ({ one }) => ({
  participant: one(tournamentParticipants, { fields: [studentAchievements.participantId], references: [tournamentParticipants.id] }),
  student: one(students, {
    fields: [studentAchievements.studentId],
    references: [students.id],
  }),
  organization: one(organizations, {
    fields: [studentAchievements.organizationId],
    references: [organizations.id],
  }),
  tournament: one(tournaments, {
    fields: [studentAchievements.tournamentId],
    references: [tournaments.id],
  }),
  createdByUser: one(users, {
    fields: [studentAchievements.createdBy],
    references: [users.id],
  }),
}))

export const tournamentsRelations = relations(tournaments, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [tournaments.organizationId],
    references: [organizations.id],
  }),
  achievements: many(studentAchievements),
  participants: many(tournamentParticipants),
}))

export const tournamentParticipantsRelations = relations(tournamentParticipants, ({ one, many }) => ({
  tournament: one(tournaments, { fields: [tournamentParticipants.tournamentId], references: [tournaments.id] }),
  student: one(students, { fields: [tournamentParticipants.studentId], references: [students.id] }),
  achievements: many(studentAchievements),
}))

export const governingBodiesRelations = relations(governingBodies, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [governingBodies.organizationId],
    references: [organizations.id],
  }),
  affiliations: many(affiliations),
}))

export const affiliationsRelations = relations(affiliations, ({ one, many }) => ({
  organization: one(organizations, {
    fields: [affiliations.organizationId],
    references: [organizations.id],
  }),
  governingBody: one(governingBodies, {
    fields: [affiliations.governingBodyId],
    references: [governingBodies.id],
  }),
  expenses: many(expenses),
}))

export const expensesRelations = relations(expenses, ({ one }) => ({
  organization: one(organizations, {
    fields: [expenses.organizationId],
    references: [organizations.id],
  }),
  affiliation: one(affiliations, {
    fields: [expenses.affiliationId],
    references: [affiliations.id],
  }),
  createdByUser: one(users, {
    fields: [expenses.createdBy],
    references: [users.id],
  }),
}))

// Events have their own bookings and immutable cash ledger. They never credit tuition.
export const campEvents = pgTable('camp_events', t => ({
  id: t.serial().primaryKey(),
  organizationId: t.integer('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  name: t.text().notNull(), description: t.text().notNull().default(''), venue: t.text().notNull().default(''),
  startDate: t.text('start_date').notNull(), endDate: t.text('end_date').notNull(), registrationDeadline: t.text('registration_deadline').notNull(), detailsDeadline: t.text('details_deadline'),
  status: t.text().notNull().default('draft'),
  registrationMode: t.text('registration_mode').notNull().default('linked'),
  transportProvided: t.boolean('transport_provided').notNull().default(true),
  dojoIds: t.jsonb('dojo_ids').$type<number[]>().notNull().default([]),
  scopeNodeId: t.integer('scope_node_id').references(() => hierarchyNodes.id, { onDelete: 'no action' }),
  scopeDojoId: t.integer('scope_dojo_id').references(() => dojos.id, { onDelete: 'no action' }),
  capacity: t.integer().notNull().default(0), bedCapacity: t.integer('bed_capacity').notNull().default(0), outboundCapacity: t.integer('outbound_capacity').notNull().default(0), returnCapacity: t.integer('return_capacity').notNull().default(0),
  prices: t.jsonb().$type<EventPrices>().notNull(), currency: t.text().notNull(),
  confirmationRule: t.text('confirmation_rule').notNull().default('staff'), deposit: t.integer().notNull().default(0),
  terms: t.text().notNull().default(''), instructions: t.text().notNull().default(''),
  formSettings: t.jsonb('form_settings').$type<EventFormSettings>().notNull().default(defaultEventFormSettings),
  fixedBudget: t.integer('fixed_budget').notNull().default(0), perPersonBudget: t.integer('per_person_budget').notNull().default(0), overheadBudget: t.integer('overhead_budget').notNull().default(0),
  createdBy: t.integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  publicRegistrationToken: t.text('public_registration_token').unique(),
  publicRegistrationEnabled: t.boolean('public_registration_enabled').notNull().default(false),
  registrationForms: t.jsonb('registration_forms').$type<EventRegistrationForm[]>().notNull().default([]),
  deletedAt: t.timestamp('deleted_at', { withTimezone: true }),
  createdAt: t.timestamp('created_at', { withTimezone: true }).notNull().defaultNow(), updatedAt: t.timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}), table => [index('camp_events_org_idx').on(table.organizationId), check('camp_events_status_check', sql`${table.status} IN ('draft','open','closed','completed','cancelled')`), check('camp_events_registration_mode_check', sql`${table.registrationMode} IN ('public','linked')`)])

export const eventBookings = pgTable('event_bookings', t => ({
  id: t.serial().primaryKey(), eventId: t.integer('event_id').notNull().references(() => campEvents.id, { onDelete: 'cascade' }),
  studentId: t.integer('student_id').references(() => students.id, { onDelete: 'no action' }),
  guestProfile: t.jsonb('guest_profile').$type<EventGuestProfile | null>(),
  dojoId: t.integer('dojo_id').references(() => dojos.id, { onDelete: 'set null' }),
  reference: t.text().notNull().unique(), requestKey: t.text('request_key').notNull(),
  status: t.text().notNull().default('provisional'),
  contactName: t.text('contact_name').notNull().default(''), contactPhone: t.text('contact_phone').notNull().default(''),
  emergencyName: t.text('emergency_name').notNull().default(''), emergencyPhone: t.text('emergency_phone').notNull().default(''),
  attendees: t.jsonb().$type<EventAttendee[]>().notNull(), prices: t.jsonb().$type<EventPrices>().notNull(),
  registrationForm: t.jsonb('registration_form').$type<EventRegistrationFormSnapshot | null>(),
  additionalFees: t.jsonb('additional_fees').$type<EventAdditionalFee[]>().notNull().default([]),
  consent: t.jsonb().$type<EventConsent>().notNull(), discount: t.integer().notNull().default(0),
  customAnswers: t.jsonb('custom_answers').$type<EventAnswer[]>().notNull().default([]),
  cancellationFee: t.integer('cancellation_fee').notNull().default(0), notes: t.text().notNull().default(''),
  version: t.integer().notNull().default(1),
  createdAt: t.timestamp('created_at', { withTimezone: true }).notNull().defaultNow(), updatedAt: t.timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}), table => [
  index('event_bookings_event_idx').on(table.eventId),
  uniqueIndex('event_bookings_request_idx').on(table.eventId, table.requestKey),
  uniqueIndex('event_bookings_active_student_idx').on(table.eventId, table.studentId).where(sql`${table.status} <> 'cancelled'`),
  check('event_bookings_status_check', sql`${table.status} IN ('provisional','pending','confirmed','waitlisted','cancelled')`),
  check('event_bookings_amounts_check', sql`${table.discount} >= 0 AND ${table.cancellationFee} >= 0`),
  check('event_bookings_identity_check', sql`(${table.studentId} IS NOT NULL AND ${table.guestProfile} IS NULL) OR (${table.studentId} IS NULL AND ${table.guestProfile} IS NOT NULL)`),
])

export const eventCosts = pgTable('event_costs', t => ({
  id: t.serial().primaryKey(), eventId: t.integer('event_id').notNull().references(() => campEvents.id, { onDelete: 'cascade' }),
  description: t.text().notNull(), supplier: t.text().notNull(), category: t.text().notNull(),
  amount: t.integer().notNull(), tax: t.integer().notNull().default(0), status: t.text().notNull().default('committed'),
  dueDate: t.text('due_date'), invoiceNumber: t.text('invoice_number').notNull().default(''),
  notes: t.text().notNull().default(''), requestKey: t.text('request_key').notNull(),
  createdAt: t.timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}), table => [index('event_costs_event_idx').on(table.eventId), uniqueIndex('event_costs_request_idx').on(table.eventId, table.requestKey), check('event_costs_amount_check', sql`${table.amount} >= 0 AND ${table.tax} >= 0`), check('event_costs_category_check', sql`${table.category} IN ('direct','overhead')`), check('event_costs_status_check', sql`${table.status} IN ('committed','incurred','cancelled')`)])

export const eventLedger = pgTable('event_ledger', t => ({
  id: t.serial().primaryKey(), eventId: t.integer('event_id').notNull().references(() => campEvents.id, { onDelete: 'cascade' }),
  bookingId: t.integer('booking_id').references(() => eventBookings.id, { onDelete: 'no action' }),
  costId: t.integer('cost_id').references(() => eventCosts.id, { onDelete: 'no action' }),
  sourceId: t.integer('source_id').references((): AnyPgColumn => eventLedger.id, { onDelete: 'no action' }),
  kind: t.text().notNull(), amount: t.integer().notNull(), tax: t.integer().notNull().default(0),
  method: t.text().notNull(), reference: t.text().notNull().default(''), receiptNumber: t.text('receipt_number').notNull().unique(),
  description: t.text().notNull(), occurredOn: t.text('occurred_on').notNull(), requestKey: t.text('request_key').notNull(),
  createdBy: t.integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: t.timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}), table => [
  index('event_ledger_event_idx').on(table.eventId), uniqueIndex('event_ledger_request_idx').on(table.eventId, table.requestKey),
  check('event_ledger_amount_check', sql`${table.amount} > 0 AND ${table.tax} >= 0 AND ${table.tax} <= ${table.amount}`),
  check('event_ledger_kind_check', sql`${table.kind} IN ('payment','refund','income','income_refund','cost_payment','cost_refund')`),
  check('event_ledger_link_check', sql`(${table.kind} IN ('payment','refund') AND ${table.bookingId} IS NOT NULL AND ${table.costId} IS NULL) OR (${table.kind} IN ('cost_payment','cost_refund') AND ${table.costId} IS NOT NULL AND ${table.bookingId} IS NULL) OR (${table.kind} IN ('income','income_refund') AND ${table.bookingId} IS NULL AND ${table.costId} IS NULL)`),
])

export const eventActivity = pgTable('event_activity', t => ({
  id: t.serial().primaryKey(), eventId: t.integer('event_id').notNull().references(() => campEvents.id, { onDelete: 'cascade' }),
  bookingId: t.integer('booking_id').references(() => eventBookings.id, { onDelete: 'no action' }),
  actor: t.text().notNull(), action: t.text().notNull(), details: t.text().notNull(),
  createdAt: t.timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}), table => [index('event_activity_event_idx').on(table.eventId)])

export const eventRegistrationRequests = pgTable('event_registration_requests', t => ({
  id: t.serial().primaryKey(),
  eventId: t.integer('event_id').notNull().references(() => campEvents.id, { onDelete: 'cascade' }),
  bookingId: t.integer('booking_id').references(() => eventBookings.id, { onDelete: 'set null' }),
  requestKey: t.text('request_key').notNull(), reference: t.text().notNull().unique(),
  status: t.text().notNull().default('submitted'),
  studentName: t.text('student_name').notNull(), dateOfBirth: t.text('date_of_birth'), currentGrade: t.text('current_grade').notNull().default(''),
  membershipNumber: t.text('membership_number').notNull().default(''), dojoId: t.integer('dojo_id').references(() => dojos.id, { onDelete: 'set null' }),
  sourceType: t.text('source_type').notNull().default('internal'), sourceDojoName: t.text('source_dojo_name').notNull().default(''), sourceCity: t.text('source_city').notNull().default(''), sourceState: t.text('source_state').notNull().default(''), sourceCountry: t.text('source_country').notNull().default(''), instructorName: t.text('instructor_name').notNull().default(''),
  contactName: t.text('contact_name').notNull(), contactPhone: t.text('contact_phone').notNull(),
  emergencyName: t.text('emergency_name').notNull().default(''), emergencyPhone: t.text('emergency_phone').notNull().default(''),
  attendees: t.jsonb().$type<EventAttendee[]>().notNull(), consent: t.jsonb().$type<EventConsent>().notNull(),
  prices: t.jsonb().$type<EventPrices>().notNull(), notes: t.text().notNull().default(''), waitlist: t.boolean().notNull().default(false),
  registrationForm: t.jsonb('registration_form').$type<EventRegistrationFormSnapshot | null>(),
  customAnswers: t.jsonb('custom_answers').$type<EventAnswer[]>().notNull().default([]),
  photoPath: t.text('photo_path'), printToken: t.text('print_token').unique(),
  physicalCopyRequired: t.boolean('physical_copy_required').notNull().default(false),
  physicalCopyInstructions: t.text('physical_copy_instructions').notNull().default(''),
  physicalCopyReceivedAt: t.timestamp('physical_copy_received_at', { withTimezone: true }),
  physicalCopyReceivedBy: t.integer('physical_copy_received_by').references(() => users.id, { onDelete: 'set null' }),
  reviewedBy: t.integer('reviewed_by').references(() => users.id, { onDelete: 'set null' }), reviewedAt: t.timestamp('reviewed_at', { withTimezone: true }),
  createdAt: t.timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}), table => [
  index('event_registration_requests_event_idx').on(table.eventId),
  uniqueIndex('event_registration_requests_key_idx').on(table.eventId, table.requestKey),
  check('event_registration_requests_status_check', sql`${table.status} IN ('submitted','approved','rejected')`),
  check('event_registration_requests_source_check', sql`${table.sourceType} IN ('internal','external')`),
])

export const eventInvitations = pgTable('event_invitations', t => ({
  eventId: t.integer('event_id').primaryKey().references(() => campEvents.id, { onDelete: 'cascade' }),
  filename: t.text().notNull(), dataBase64: t.text('data_base64').notNull(),
  uploadedBy: t.integer('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
  uploadedAt: t.timestamp('uploaded_at', { withTimezone: true }).notNull().defaultNow(),
}))

// Collection receipts combine existing tuition cash entries and event ledger
// entries. Cash remains in its original ledger and is never duplicated here.
export const feeCollections = pgTable('fee_collections', t => ({
  id: t.serial().primaryKey(),
  organizationId: t.integer('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  studentId: t.integer('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
  receiptNumber: t.text('receipt_number').notNull().unique(), requestKey: t.text('request_key').notNull(),
  amount: t.integer().notNull(), method: t.text().notNull(), receivedOn: t.text('received_on').notNull(),
  reference: t.text().notNull().default(''), notes: t.text().notNull().default(''),
  allocations: t.jsonb().$type<CollectionAllocation[]>().notNull().default([]),
  createdBy: t.integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: t.timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}), table => [uniqueIndex('fee_collections_request_idx').on(table.organizationId, table.requestKey), index('fee_collections_student_idx').on(table.studentId), check('fee_collections_amount_check', sql`${table.amount} > 0`)])

export const studentFeeCharges = pgTable('student_fee_charges', t => ({
  id: t.serial().primaryKey(), organizationId: t.integer('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' }),
  studentId: t.integer('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
  type: t.text().$type<AdditionalFeeType>().notNull(), label: t.text().notNull(), amount: t.integer().notNull(),
  feePlanId: t.integer('fee_plan_id').references(() => feePlans.id, { onDelete: 'set null' }),
  eventBookingId: t.integer('event_booking_id').references(() => eventBookings.id, { onDelete: 'no action' }),
  sourcePaymentId: t.integer('source_payment_id').references(() => payments.id, { onDelete: 'set null' }),
  sourceCollectionId: t.integer('source_collection_id').references(() => feeCollections.id, { onDelete: 'set null' }),
  version: t.integer().notNull().default(1),
  createdBy: t.integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: t.timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: t.timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}), table => [index('student_fee_charges_student_idx').on(table.studentId), uniqueIndex('student_fee_charges_booking_idx').on(table.eventBookingId).where(sql`${table.eventBookingId} IS NOT NULL`), check('student_fee_charges_amount_check', sql`${table.amount} >= 0`)])

export const studentChargeRevisions = pgTable('student_charge_revisions', t => ({
  id: t.serial().primaryKey(), chargeId: t.integer('charge_id').notNull().references(() => studentFeeCharges.id, { onDelete: 'cascade' }),
  version: t.integer().notNull(), label: t.text().notNull(), amount: t.integer().notNull(), reason: t.text().notNull(),
  actorId: t.integer('actor_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: t.timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}), table => [uniqueIndex('student_charge_revisions_version_idx').on(table.chargeId, table.version)])
