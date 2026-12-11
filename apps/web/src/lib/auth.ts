import { authenticateLocalOwner } from "@opportunity-os/core";
import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { z } from "zod";

const credentialsSchema = z.object({
  email: z.string().trim().max(254).pipe(z.email()),
  password: z.string().min(1).max(1024)
});

export const { auth, handlers, signOut } = NextAuth({
  pages: { signIn: "/login" },
  session: { strategy: "jwt" },
  providers: [Credentials({
    credentials: { email: {}, password: { type: "password" } },
    async authorize(input) {
      const credentials = credentialsSchema.safeParse(input);
      if (!credentials.success) return null;
      return authenticateLocalOwner(credentials.data.email, credentials.data.password);
    }
  })]
});
