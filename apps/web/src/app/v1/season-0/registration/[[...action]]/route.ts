import { registrationHandler } from "@/mvp/season-0/registration-handler";

// Explicit HEAD prevents Next from invoking GET on an OAuth callback.
export {
  registrationHandler as GET,
  registrationHandler as POST,
  registrationHandler as HEAD,
  registrationHandler as OPTIONS,
  registrationHandler as PUT,
  registrationHandler as PATCH,
  registrationHandler as DELETE,
};
