export const MARKDOWN_SCRIPT = (maxChars: number) => {
  const root = document.querySelector("main, article, [role=main]") ?? document.body;
  if (!root) return "";
  const skip = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "SVG", "NAV", "FOOTER", "ASIDE", "FORM", "BUTTON", "IFRAME", "TEMPLATE"]);
  const squash = (s: string) => s.replace(/\s+/g, " ");
  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return squash(node.textContent ?? "");
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const el = node as HTMLElement;
    if (skip.has(el.tagName) || el.getAttribute("aria-hidden") === "true") return "";
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return "";
    const inner = () => Array.from(el.childNodes).map(walk).join("");
    switch (el.tagName) {
      case "H1": case "H2": case "H3": case "H4": case "H5": case "H6":
        return `\n\n${"#".repeat(Number(el.tagName[1]))} ${inner().trim()}\n\n`;
      case "P": case "SECTION": case "DIV": case "HEADER": case "FIGURE": case "BLOCKQUOTE": {
        const t = inner().trim();
        if (!t) return "";
        return el.tagName === "BLOCKQUOTE" ? `\n\n> ${t.replace(/\n/g, "\n> ")}\n\n` : `\n\n${t}\n\n`;
      }
      case "BR": return "\n";
      case "HR": return "\n\n---\n\n";
      case "LI": {
        const parent = el.parentElement;
        const marker = parent?.tagName === "OL" ? `${Array.from(parent.children).indexOf(el) + 1}.` : "-";
        return `\n${marker} ${inner().trim()}`;
      }
      case "UL": case "OL": return `\n${inner()}\n`;
      case "A": {
        const label = inner().trim();
        const href = (el as HTMLAnchorElement).href;
        return label && href && !href.startsWith("javascript:") ? `[${label}](${href})` : label;
      }
      case "STRONG": case "B": { const t = inner().trim(); return t ? `**${t}**` : ""; }
      case "EM": case "I": { const t = inner().trim(); return t ? `_${t}_` : ""; }
      case "CODE": return el.closest("pre") ? inner() : `\`${inner()}\``;
      case "PRE": return `\n\n\`\`\`\n${el.innerText}\n\`\`\`\n\n`;
      case "IMG": { const img = el as HTMLImageElement; return img.alt ? `![${img.alt}](${img.src})` : ""; }
      case "TABLE": {
        const rows = Array.from(el.querySelectorAll("tr")).map((tr) =>
          Array.from(tr.children).map((cell) => squash((cell as HTMLElement).innerText).trim().replace(/\|/g, "\\|")),
        );
        if (!rows.length) return "";
        const width = Math.max(...rows.map((r) => r.length));
        const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => r[i] ?? "").join(" | ")} |`;
        return `\n\n${line(rows[0])}\n| ${Array(width).fill("---").join(" | ")} |\n${rows.slice(1).map(line).join("\n")}\n\n`;
      }
      default: return inner();
    }
  };
  const title = document.title ? `# ${document.title}\n\n` : "";
  let md = (title + walk(root)).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (md.length > maxChars) md = md.slice(0, maxChars) + "\n…[truncated]";
  return md;
};
