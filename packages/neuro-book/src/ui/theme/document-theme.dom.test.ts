/**
 * 文档根主题写入（docs/specs/theme/skins.md 输出 2、20）：`data-nb-skin`、`data-nb-skin-glass`、
 * `data-nb-skin-input-frost` 与行内变量在切回普通主题或 `clear()` 时彻底清掉，不留残留。
 */
import {afterEach, describe, expect, it} from "vitest";

import {createDocumentThemeWriter} from "./document-theme";

describe("createDocumentThemeWriter", () => {
    const writers: Array<ReturnType<typeof createDocumentThemeWriter>> = [];
    afterEach(() => {
        for (const writer of writers.splice(0)) writer.clear();
    });

    it("写入玻璃与冰霜标记及行内变量，切回普通主题后全部清除", () => {
        const writer = createDocumentThemeWriter();
        writers.push(writer);

        writer.apply({
            themeId: "nbook",
            skin: "example.winter-glass.winter",
            appearance: "dark",
            glass: true,
            inputFrost: true,
            vars: {
                "--skin-glass-blur": "blur(22px) saturate(135%)",
                "--skin-glass-card-surface": "rgba(10, 18, 32, 0.56)",
            },
        });

        const root = document.documentElement;
        expect(root.dataset.nbTheme).toBe("nbook");
        expect(root.dataset.nbSkin).toBe("example.winter-glass.winter");
        expect(root.dataset.nbAppearance).toBe("dark");
        expect(root.dataset.nbSkinGlass).toBe("");
        expect(root.dataset.nbSkinInputFrost).toBe("");
        expect(root.style.getPropertyValue("--skin-glass-blur")).toBe("blur(22px) saturate(135%)");

        writer.apply({
            themeId: "nbook",
            skin: "nbook",
            appearance: "light",
            vars: {"--bg-main": "#ece8df"},
        });

        expect(root.dataset.nbSkin).toBe("nbook");
        expect(root.dataset.nbSkinGlass).toBeUndefined();
        expect(root.dataset.nbSkinInputFrost).toBeUndefined();
        expect(root.style.getPropertyValue("--skin-glass-blur")).toBe("");
        expect(root.style.getPropertyValue("--skin-glass-card-surface")).toBe("");
        expect(root.style.getPropertyValue("--bg-main")).toBe("#ece8df");

        writer.clear();
        expect(root.dataset.nbSkin).toBeUndefined();
        expect(root.dataset.nbTheme).toBeUndefined();
        expect(root.style.getPropertyValue("--bg-main")).toBe("");
    });
});
