// A one-shot message for the login page, kept across the sign-out that follows a password change.
const KEY = "nipopeto_login_notice";

export const loginNotice = {
  set: (message: string) => sessionStorage.setItem(KEY, message),
  take: () => {
    const message = sessionStorage.getItem(KEY) ?? "";
    sessionStorage.removeItem(KEY);
    return message;
  },
};
