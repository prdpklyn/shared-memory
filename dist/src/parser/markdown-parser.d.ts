export interface MarkdownSection {
    title: string;
    level: number;
    content: string;
    subsections: MarkdownSection[];
}
export declare const parseMarkdownSections: (markdown: string) => MarkdownSection[];
export declare const flattenSections: (sections: MarkdownSection[]) => MarkdownSection[];
