/**
 * Shared pieces for admin forms built on Conform's future API.
 *
 * Errors are kept as Lingui descriptors and translated when they render, so a
 * locale switch updates messages that are already showing. Messages the
 * server wrote arrive as plain strings and render as they are.
 */

import { defineCustomState, type FormError } from "@conform-to/react/future";
import type { MessageDescriptor } from "@lingui/core";

import { ApiResponseError } from "./api/client.js";

export type FieldMessage = MessageDescriptor | string;

export type FieldErrors = FormError<FieldMessage[]>;

/** Field errors for `onValidate`, or null when every field is valid. */
export function fieldErrors(
	problems: Partial<Record<string, FieldMessage | undefined>>,
): FieldErrors | null {
	const entries = Object.entries(problems).filter(
		(entry): entry is [string, FieldMessage] => entry[1] !== undefined,
	);
	if (entries.length === 0) return null;
	return {
		formErrors: null,
		fieldErrors: Object.fromEntries(entries.map(([name, message]) => [name, [message]])),
	};
}

/** The first error of a field, translated, for a Kumo control's `error` prop. */
export function firstError(
	translate: (message: MessageDescriptor) => string,
	errors: FieldMessage[] | undefined,
): string | undefined {
	const message = errors?.[0];
	if (message === undefined) return undefined;
	return typeof message === "string" ? message : translate(message);
}

/** A submitted text value, trimmed the way the form sends it. */
export function textValue(value: unknown): string {
	return typeof value === "string" ? value.trim() : "";
}

/**
 * Whether the latest server answer landed on the form's fields. A submit
 * clears it, so a refusal that arrives after the user edited the form (and
 * that Conform therefore drops) can still be shown in the dialog's banner.
 */
export const serverErrorShown = defineCustomState({
	initialize: () => false,
	handleIntent: (shown, { intent }) => (intent.type === "submit" ? false : shown),
	handleResult: (shown, { phase, result }) => (phase === "server" ? result.error !== null : shown),
});

const INDEX = /^\d+$/;

/** `items.0.name` (the server's issue path) as Conform's field name `items[0].name`. */
function fieldName(path: string): string {
	return path
		.split(".")
		.map((segment, index) =>
			INDEX.test(segment) ? `[${segment}]` : index === 0 ? segment : `.${segment}`,
		)
		.join("");
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

/**
 * The per-field issues of a `VALIDATION_ERROR` response, keyed by field name,
 * or null when the response carries none that `names` can show.
 */
export function serverFieldErrors(error: unknown, names: readonly string[]): FieldErrors | null {
	if (!(error instanceof ApiResponseError) || error.code !== "VALIDATION_ERROR") return null;
	const issues: unknown = error.details?.issues;
	if (!Array.isArray(issues)) return null;
	const errors: Record<string, FieldMessage[]> = {};
	for (const issue of issues as unknown[]) {
		if (!isRecord(issue)) continue;
		const { path, message } = issue;
		if (typeof path !== "string" || typeof message !== "string") continue;
		const name = fieldName(path);
		if (!names.includes(name)) return null;
		(errors[name] ??= []).push(message);
	}
	return Object.keys(errors).length > 0 ? { formErrors: null, fieldErrors: errors } : null;
}
