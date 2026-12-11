import { createAuthClient } from "better-auth/react";

// No baseURL: requests go to this origin's /api/auth, which is proxied to the API.
export const authClient = createAuthClient();
