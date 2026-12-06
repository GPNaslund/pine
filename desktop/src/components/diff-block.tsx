import { FileCodeIcon } from "lucide-react";
import { memo, useMemo } from "react";
import { CodeBlock, CodeBlockActions, CodeBlockContent, CodeBlockCopyButton, CodeBlockHeader, CodeBlockLine, CodeBlockTitle } from "@/components/ui/code-block";
import { parseDiffLines } from "@/lib/diff-lines";
import { cn } from "@/lib/utils";

/**
 * A unified diff in pine's colors, shared by the Changes panel, chat markdown blocks, and the
 * manual. Line variants carry pine's semantic diff roles (`--add`, `--del`, `--info`) from
 * `index.css`; with a header (`language` or `file`), the copy button sits in the header as in
 * `AnswerCode`, and without one it floats on hover/focus as in `Printed`.
 */
export const DiffBlock = memo(function DiffBlock({ text, language, file, className, contentClassName }: { text: string; language?: string; file?: string; className?: string; contentClassName?: string }) {
	const lines = useMemo(() => parseDiffLines(text), [text]);
	const headed = Boolean(file || language);
	return (
		<CodeBlock data-diff="" data-language={language || undefined} className={cn("select-text", className)}>
			{headed ? (
				<CodeBlockHeader>
					{file ? (
						<CodeBlockTitle title={file}>
							<FileCodeIcon />
							{file}
						</CodeBlockTitle>
					) : (
						<CodeBlockTitle>{language}</CodeBlockTitle>
					)}
					<CodeBlockActions>
						<CodeBlockCopyButton value={text} />
					</CodeBlockActions>
				</CodeBlockHeader>
			) : (
				<CodeBlockActions>
					<CodeBlockCopyButton value={text} />
				</CodeBlockActions>
			)}
			<CodeBlockContent className={cn("leading-normal", contentClassName)}>
				{lines.map((line, i) => {
					if (line.kind === "hunk") return <CodeBlockLine key={i} variant="highlighted">{line.text}</CodeBlockLine>;
					if (line.kind === "added") return <CodeBlockLine key={i} variant="added">{line.text}</CodeBlockLine>;
					if (line.kind === "removed") return <CodeBlockLine key={i} variant="removed">{line.text}</CodeBlockLine>;
					if (line.kind === "file" || line.kind === "meta") return <CodeBlockLine key={i} data-diff-kind={line.kind}>{line.text}</CodeBlockLine>;
					return <CodeBlockLine key={i}>{line.text}</CodeBlockLine>;
				})}
			</CodeBlockContent>
		</CodeBlock>
	);
});
