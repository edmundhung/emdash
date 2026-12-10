import { Input, LayerDialog, Select } from "@cloudflare/kumo";
import {
	isDirty,
	parseSubmission,
	report,
	type Submission,
	useControl,
	useForm,
	useFormData,
} from "@conform-to/react/future";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import * as React from "react";

import { ApiResponseError } from "../../lib/api/client.js";
import { fieldErrors, firstError, serverErrorShown, textValue } from "../../lib/conform.js";
import { guardUnsavedInput } from "../../lib/dialog-form.js";
import { DialogError, getMutationError } from "../DialogError.js";
import { HelpLabel } from "../FieldHelpLabel.js";
import { useRolesConfig } from "./useRolesConfig.js";

const DEFAULT_ROLE = 30; // Author
const DEFAULT_VALUE = { email: "", role: String(DEFAULT_ROLE) };

/** The address check the server applies to an invite (Zod's `z.email()`). */
const EMAIL_PATTERN =
	/^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

function emailProblem(email: string): MessageDescriptor | undefined {
	if (!email) return msg`Enter an email address.`;
	if (!EMAIL_PATTERN.test(email)) {
		return msg`Enter a valid email address, such as name@example.com.`;
	}
	return undefined;
}

const EMAIL_TAKEN = msg`Another user already uses this email address. Enter a different one.`;

function isUserExists(error: unknown): boolean {
	return error instanceof ApiResponseError && error.code === "USER_EXISTS";
}

export interface InviteUserModalProps {
	open: boolean;
	isSending?: boolean;
	/** The last invite request's failure; pass the mutation's `error`. */
	error?: unknown;
	/** When set, shows a copy-link view instead of the form (no email provider) */
	inviteUrl?: string | null;
	onOpenChange: (open: boolean) => void;
	onInvite: (email: string, role: number) => void;
}

/**
 * Invite user modal — sends invite email or shows copy-link fallback
 */
export function InviteUserModal({
	open,
	isSending,
	error,
	inviteUrl,
	onOpenChange,
	onInvite,
}: InviteUserModalProps) {
	const { t } = useLingui();
	const { roles, roleLabels } = useRolesConfig();
	const [copied, setCopied] = React.useState(false);
	const [copyError, setCopyError] = React.useState(false);
	const [formKey, setFormKey] = React.useState(0);
	const formId = React.useId();
	/** The submission the parent's `error` answers. */
	const sentRef = React.useRef<Submission | null>(null);

	const copyTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

	// Reset form when modal opens
	React.useEffect(() => {
		if (open) {
			setCopied(false);
			setCopyError(false);
			setFormKey((key) => key + 1);
		}
	}, [open]);

	// The parent owns the request, so its refusal arrives as a prop; only a new `error` is a
	// new answer. A refusal for an address edited during the request isn't the field's.
	const lastResult = React.useMemo(() => {
		const sent = sentRef.current;
		if (!isUserExists(error) || !sent) return null;
		// Conform 1.21.4 applies a result even when the form changed after it was sent. Its
		// next release ignores such results itself, and this check can go.
		const formElement = document.forms.namedItem(formId);
		if (formElement && isDirty(new FormData(formElement), { defaultValue: sent.payload })) {
			return null;
		}
		return report(sent, { error: fieldErrors({ email: EMAIL_TAKEN }) });
	}, [error]);

	const { form, fields } = useForm({
		id: formId,
		key: String(formKey),
		defaultValue: DEFAULT_VALUE,
		lastResult,
		customState: { serverErrorShown },
		shouldRevalidate: "onInput",
		onValidate({ payload }) {
			const email = textValue(payload.email);
			return {
				error: fieldErrors({ email: emailProblem(email) }),
				value: { email, role: Number(payload.role) },
			};
		},
		onSubmit(event, { formData, value }) {
			event.preventDefault();
			if (isSending) return;
			sentRef.current = parseSubmission(formData);
			onInvite(value.email, value.role);
		},
	});
	const role = useControl({ defaultValue: fields.role.defaultValue });
	const dirty = useFormData(
		form.id,
		(formData) => isDirty(formData, { defaultValue: DEFAULT_VALUE }) === true,
		{
			fallback: false,
		},
	);

	const emailError = firstError(t, fields.email.errors);
	// A refusal for an address edited during the request isn't the field's, so it stays in the banner.
	const requestError =
		isUserExists(error) && form.customState.serverErrorShown ? null : getMutationError(error);

	// Clean up timeout on unmount
	React.useEffect(() => {
		return () => {
			if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
		};
	}, []);

	// The invite link can't be shown again, so only Done or Escape may dismiss it.
	const unsaved = inviteUrl ? true : dirty;

	const handleCopyUrl = async () => {
		if (!inviteUrl) return;
		try {
			await navigator.clipboard.writeText(inviteUrl);
			setCopied(true);
			setCopyError(false);
			copyTimeoutRef.current = setTimeout(setCopied, 2000, false);
		} catch {
			// Clipboard API can fail in insecure contexts
			setCopyError(true);
		}
	};

	return (
		<LayerDialog.Root
			open={open}
			{...guardUnsavedInput(unsaved, onOpenChange)}
			dismissDisabled={isSending}
		>
			<LayerDialog.Content size="sm">
				<LayerDialog.Title>{inviteUrl ? t`Invite Link Created` : t`Invite User`}</LayerDialog.Title>
				<LayerDialog.Description>
					{inviteUrl
						? t`No email provider configured. Share this link manually.`
						: t`Send an invitation email to a new team member.`}
				</LayerDialog.Description>
				<LayerDialog.Body>
					{inviteUrl ? (
						/* Copy-link view — shown when no email provider is configured */
						<div className="space-y-4">
							<div className="rounded-lg border border-kumo-warning/50 bg-kumo-warning-tint p-4">
								<p className="text-sm text-kumo-warning font-medium">
									{t`Share this link with the invited user`}
								</p>
								<p className="text-xs text-kumo-subtle mt-1">
									{t`This link expires in 7 days and can only be used once.`}
								</p>
							</div>

							<code
								dir="ltr"
								className="block rounded bg-kumo-tint px-3 py-2 text-sm font-mono border break-all"
							>
								{inviteUrl}
							</code>
							{copied && <p className="text-xs text-kumo-success">{t`Copied to clipboard`}</p>}
							{copyError && (
								<p className="text-xs text-kumo-warning">
									{t`Could not copy automatically. Please select the URL above and copy manually.`}
								</p>
							)}
						</div>
					) : (
						/* Standard invite form */
						<form {...form.props}>
							<div className="grid gap-5">
								{/* Email */}
								<Input
									key={fields.email.key}
									dir="ltr"
									label={t`Email address`}
									type="email"
									name={fields.email.name}
									defaultValue={fields.email.defaultValue}
									placeholder={t`colleague@example.com`}
									required
									autoComplete="off"
									error={emailError}
									aria-invalid={emailError ? true : undefined}
								/>

								{/* Role */}
								<Select
									label={
										<HelpLabel
											help={t`The invited user will have this role once they complete registration.`}
										>
											{t`Role`}
										</HelpLabel>
									}
									aria-label={t`Role`}
									className="w-full"
									value={role.value ?? DEFAULT_VALUE.role}
									onValueChange={(v) => v !== null && role.change(v)}
									items={roleLabels}
								>
									{roles.map((r) => (
										<Select.Option key={r.value} value={r.value.toString()}>
											<div>
												<div>{r.label}</div>
												<div className="text-xs text-kumo-subtle">{r.description}</div>
											</div>
										</Select.Option>
									))}
								</Select>
								<input ref={role.register} name={fields.role.name} hidden />

								<DialogError message={requestError} />
							</div>
						</form>
					)}
				</LayerDialog.Body>
				{inviteUrl ? (
					<LayerDialog.Actions dismissLabel={t`Done`}>
						{/* The key mounts a new button rather than reusing Send's, so autoFocus applies. */}
						<LayerDialog.Action key="copy-invite-link" autoFocus onClick={handleCopyUrl}>
							{t`Copy invite link`}
						</LayerDialog.Action>
					</LayerDialog.Actions>
				) : (
					<LayerDialog.Actions dismissLabel={t`Cancel`}>
						<LayerDialog.Action type="submit" form={formId} disabled={isSending}>
							{isSending ? t`Sending...` : t`Send Invite`}
						</LayerDialog.Action>
					</LayerDialog.Actions>
				)}
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}
