/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as __tests___convexTestHarness from "../__tests__/convexTestHarness.js";
import type * as __tests___monthlyReportFixture from "../__tests__/monthlyReportFixture.js";
import type * as auth from "../auth.js";
import type * as auth_emailOtp from "../auth/emailOtp.js";
import type * as authz from "../authz.js";
import type * as brevoNode from "../brevoNode.js";
import type * as collectionLinks from "../collectionLinks.js";
import type * as crons from "../crons.js";
import type * as data from "../data.js";
import type * as drive from "../drive.js";
import type * as driveNode from "../driveNode.js";
import type * as duesCore from "../duesCore.js";
import type * as duesMaintenance from "../duesMaintenance.js";
import type * as emailDeliveryCore from "../emailDeliveryCore.js";
import type * as emailTemplates from "../emailTemplates.js";
import type * as errors from "../errors.js";
import type * as http from "../http.js";
import type * as monthlyReports from "../monthlyReports.js";
import type * as notificationCore from "../notificationCore.js";
import type * as notificationPrefs from "../notificationPrefs.js";
import type * as push from "../push.js";
import type * as pushCore from "../pushCore.js";
import type * as pushNode from "../pushNode.js";
import type * as reminders from "../reminders.js";
import type * as reportCore from "../reportCore.js";
import type * as submissions from "../submissions.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  "__tests__/convexTestHarness": typeof __tests___convexTestHarness;
  "__tests__/monthlyReportFixture": typeof __tests___monthlyReportFixture;
  auth: typeof auth;
  "auth/emailOtp": typeof auth_emailOtp;
  authz: typeof authz;
  brevoNode: typeof brevoNode;
  collectionLinks: typeof collectionLinks;
  crons: typeof crons;
  data: typeof data;
  drive: typeof drive;
  driveNode: typeof driveNode;
  duesCore: typeof duesCore;
  duesMaintenance: typeof duesMaintenance;
  emailDeliveryCore: typeof emailDeliveryCore;
  emailTemplates: typeof emailTemplates;
  errors: typeof errors;
  http: typeof http;
  monthlyReports: typeof monthlyReports;
  notificationCore: typeof notificationCore;
  notificationPrefs: typeof notificationPrefs;
  push: typeof push;
  pushCore: typeof pushCore;
  pushNode: typeof pushNode;
  reminders: typeof reminders;
  reportCore: typeof reportCore;
  submissions: typeof submissions;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
