import { defineRegistry } from "../registry.js";
import { devLogin } from "./login.js";
import { accountSignup, accountVerifyEmail } from "./account.js";
import { siteCreate, siteGet, siteList } from "./site.js";
import { templateList, siteCreateFromTemplate, siteClone } from "./template.js";
import { domainAdd, domainList, domainVerify, domainRemove } from "./domain.js";
import { themeGet, themeSet } from "./theme.js";
import { pageCreate, pageGet, pageList, pageWrite } from "./page.js";
import { postCreate, postGet, postList, postWrite } from "./post.js";
import { productCreate, productGet, productList, productWrite } from "./product.js";
import { orderList, orderGet, orderExport, orderMarkShipped } from "./order.js";
import { formConfigure, formGet, submissionList, submissionExport, contactsExport, submissionGet, submissionDelete, webhookDeliveryList } from "./form.js";
import { eventSignupWidgetGet, eventSignupList, eventSignupExport, eventSignupDelete } from "./event-signup.js";
import { assetUpload, assetList } from "./asset.js";
import { tokenCreate } from "./token.js";
import { siteOutline } from "./outline.js";
import { publishCreate, publishList, publishRollback } from "./publish.js";
import { pull, exportSite } from "./pull.js";
import { push, importSite } from "./push.js";
import { diff } from "./diff.js";
import { build } from "./build.js";
import { preview } from "./preview.js";
import { exportBundle } from "./export-bundle.js";
import { eject } from "./eject.js";
import { memberInvite, memberList, memberUpdateRole, memberRemove } from "./member.js";
import { subscriptionGet, planUpgrade, planCancel } from "./plan.js";
import { availabilitySet, availabilityGet } from "./availability.js";
import { usageGet } from "./usage.js";
import { bookingList, bookingGet, bookingDelete, bookingCancel } from "./booking.js";
import { calendarConnect, calendarDisconnect, calendarStatus } from "./calendar.js";
import { stripeConnect, stripeDisconnect, stripeStatus } from "./stripe-connect.js";

/**
 * Every command apps/cli and apps/mcp expose, in one place. Both wrap this
 * list mechanically rather than reimplementing commands — that mechanical
 * wrapping is what keeps MCP from drifting off the CLI (ADR-0003).
 */
export const commandRegistry = defineRegistry([
  devLogin,
  accountSignup,
  accountVerifyEmail,
  siteCreate,
  siteList,
  siteGet,
  templateList,
  siteCreateFromTemplate,
  siteClone,
  domainAdd,
  domainList,
  domainVerify,
  domainRemove,
  themeGet,
  themeSet,
  pageCreate,
  pageList,
  pageGet,
  pageWrite,
  postCreate,
  postList,
  postGet,
  postWrite,
  productCreate,
  productList,
  productGet,
  productWrite,
  orderList,
  orderGet,
  orderExport,
  orderMarkShipped,
  formConfigure,
  formGet,
  submissionList,
  submissionExport,
  contactsExport,
  submissionGet,
  submissionDelete,
  webhookDeliveryList,
  eventSignupWidgetGet,
  eventSignupList,
  eventSignupExport,
  eventSignupDelete,
  assetUpload,
  assetList,
  tokenCreate,
  siteOutline,
  publishCreate,
  publishList,
  publishRollback,
  pull,
  exportSite,
  push,
  importSite,
  diff,
  build,
  preview,
  exportBundle,
  eject,
  memberInvite,
  memberList,
  memberUpdateRole,
  memberRemove,
  subscriptionGet,
  usageGet,
  planUpgrade,
  planCancel,
  availabilitySet,
  availabilityGet,
  bookingList,
  bookingGet,
  bookingDelete,
  bookingCancel,
  calendarConnect,
  calendarDisconnect,
  calendarStatus,
  stripeConnect,
  stripeDisconnect,
  stripeStatus,
]);

export {
  devLogin,
  accountSignup,
  accountVerifyEmail,
  siteCreate,
  siteList,
  siteGet,
  templateList,
  siteCreateFromTemplate,
  siteClone,
  domainAdd,
  domainList,
  domainVerify,
  domainRemove,
  themeGet,
  themeSet,
  pageCreate,
  pageList,
  pageGet,
  pageWrite,
  postCreate,
  postList,
  postGet,
  postWrite,
  productCreate,
  productList,
  productGet,
  productWrite,
  orderList,
  orderGet,
  orderExport,
  orderMarkShipped,
  formConfigure,
  formGet,
  submissionList,
  submissionExport,
  contactsExport,
  submissionGet,
  submissionDelete,
  webhookDeliveryList,
  eventSignupWidgetGet,
  eventSignupList,
  eventSignupExport,
  eventSignupDelete,
  assetUpload,
  assetList,
  tokenCreate,
  siteOutline,
  publishCreate,
  publishList,
  publishRollback,
  pull,
  exportSite,
  push,
  importSite,
  diff,
  build,
  preview,
  exportBundle,
  eject,
  memberInvite,
  memberList,
  memberUpdateRole,
  memberRemove,
  subscriptionGet,
  usageGet,
  planUpgrade,
  planCancel,
  availabilitySet,
  availabilityGet,
  bookingList,
  bookingGet,
  bookingDelete,
  bookingCancel,
  calendarConnect,
  calendarDisconnect,
  calendarStatus,
  stripeConnect,
  stripeDisconnect,
  stripeStatus,
};
