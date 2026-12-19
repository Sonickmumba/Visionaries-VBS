import { randomUUID } from "node:crypto";
import { passwords } from "./passwords.js";
import { ensureCsrfToken } from "../middleware/csrf.js";
import passport from "passport";
import { Strategy as LocalStrategy } from "passport-local";
import { query } from "../db/pool.js";

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    is_active: user.is_active,
    email_verified_at: user.email_verified_at,
  };
}

passport.use(new LocalStrategy(
  { usernameField: "email", passwordField: "password" },
  async (email, password, done) => {
    try {
      const { rows: [user] } = await query(
        `SELECT id, email, role, is_active, email_verified_at, membership_state, password_hash,
                updated_at::text AS version FROM users WHERE email = $1`,
        [email.toLowerCase()]
      );
      if (!user || (!user.is_active && user.membership_state !== "PENDING")) return done(null, false);
      if (!await passwords.compare(password, user.password_hash)) return done(null, false);

      if (user.membership_state === "PENDING" || !user.email_verified_at) {
        const reason = user.email_verified_at ? "Your membership is awaiting administrator approval."
          : "Please verify your email before signing in.";
        return done(null, false, { reason, id: user.id });
      }
      return done(null, publicUser(user), { version: user.version });
    } catch (error) {
      return done(error);
    }
  }
));

// Set session metadata after rotation and before Passport's single session save.
passport.serializeUser((req, user, done) => {
  req.session.authenticatedAt = Date.now();
  req.session.streamKey = randomUUID();
  ensureCsrfToken(req);
  done(null, user.id);
});

passport.deserializeUser(async (id, done) => {
  try {
    const { rows } = await query("SELECT id, email, role, is_active, email_verified_at FROM users WHERE id = $1", [id]);
    const user = publicUser(rows[0]);
    if (!user || !user.is_active || !user.email_verified_at) return done(null, false);
    return done(null, user);
  } catch (error) {
    return done(error);
  }
});

export { passport };
