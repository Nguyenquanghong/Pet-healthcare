import { useState, type ChangeEvent, type FormEvent } from "react";
import { Eye, EyeOff, KeyRound } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { apiClient } from "../../services/apiClient";
import { loginNotice } from "../../services/loginNotice";
import { useSession } from "../../store/SessionContext";

type PasswordForm = { currentPassword: string; newPassword: string; confirmPassword: string };
const emptyForm: PasswordForm = { currentPassword: "", newPassword: "", confirmPassword: "" };

// Same rules as the server (POST /auth/me/password), checked first so an obvious slip costs no request.
function validate(form: PasswordForm): string {
  if (!form.currentPassword) return "Nhập mật khẩu hiện tại.";
  if (!form.newPassword) return "Nhập mật khẩu mới.";
  if (form.newPassword.length < 8 || form.newPassword.length > 128) return "Mật khẩu mới phải có từ 8 đến 128 ký tự.";
  if (form.newPassword !== form.confirmPassword) return "Mật khẩu nhập lại không khớp với mật khẩu mới.";
  if (form.newPassword === form.currentPassword) return "Mật khẩu mới phải khác mật khẩu hiện tại.";
  return "";
}

// Any admin-area account (admin, staff, doctor) changes its own password here. As in the owner profile, the
// server revokes every session issued before the change, this one included: sign out on purpose and let the
// login page say so, instead of letting the next request fail with 401.
export function PasswordChangePanel() {
  const { logout } = useSession();
  const [form, setForm] = useState<PasswordForm>(emptyForm);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const field = (key: keyof PasswordForm) => (event: ChangeEvent<HTMLInputElement>) => {
    setForm(value => ({ ...value, [key]: event.target.value }));
    setError("");
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const problem = validate(form);
    if (problem) return setError(problem);
    setBusy(true); setError("");
    try {
      await apiClient.post("/auth/me/password", form);
      loginNotice.set("Đã đổi mật khẩu. Hãy đăng nhập lại bằng mật khẩu mới.");
      logout();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Không đổi được mật khẩu.");
      setBusy(false);
    }
  };

  const type = visible ? "text" : "password";
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-6" aria-label="Đổi mật khẩu">
      <h2 className="mb-2 flex items-center gap-2 text-lg font-semibold text-slate-900"><KeyRound size={20} className="text-primary" /> Đổi mật khẩu</h2>
      <p id="password-change-hint" className="mb-5 text-xs text-slate-500">Mật khẩu mới gồm 8 đến 128 ký tự và khác mật khẩu hiện tại. Sau khi đổi, mọi phiên đăng nhập cũ bị đóng và bạn cần đăng nhập lại.</p>
      {error && <div role="alert" className="mb-4 rounded-md border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm font-medium text-rose-700">{error}</div>}
      <form className="space-y-4" onSubmit={submit} noValidate>
        <Input id="password-current" label="Mật khẩu hiện tại" type={type} value={form.currentPassword} onChange={field("currentPassword")} autoComplete="current-password" disabled={busy} />
        <Input id="password-new" label="Mật khẩu mới" type={type} value={form.newPassword} onChange={field("newPassword")} autoComplete="new-password" aria-describedby="password-change-hint" disabled={busy} />
        <Input id="password-confirm" label="Nhập lại mật khẩu mới" type={type} value={form.confirmPassword} onChange={field("confirmPassword")} autoComplete="new-password" disabled={busy} />
        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-600">
          <input type="checkbox" checked={visible} onChange={event => setVisible(event.target.checked)} className="h-4 w-4 rounded border-slate-300 text-primary focus:ring-primary" />
          {visible ? <EyeOff size={16} /> : <Eye size={16} />}
          Hiện mật khẩu
        </label>
        <div className="flex justify-end border-t border-slate-200 pt-4">
          <Button type="submit" disabled={busy}>{busy ? "Đang đổi..." : "Đổi mật khẩu"}</Button>
        </div>
      </form>
    </section>
  );
}
