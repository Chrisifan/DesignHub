# Lucide icons

Source: https://registry.npmjs.org/lucide-static/-/lucide-static-0.468.0.tgz
Version: lucide-static 0.468.0 (pinned asset snapshot), downloaded 2026-09-09.
License: ISC, with upstream Feather attribution; full text in LICENSE.
Copied exact SVG bytes from package/icons. more-horizontal.svg is the original ellipsis.svg under a compatible local filename. unlock.svg is the original lock-open.svg. The upstream Lucide glyphs were not redrawn. Assets are served locally; the application makes no icon/font network requests.

The missing `user.svg` (local operator), `badge.svg` (onboarding nickname), and `arrow-down.svg` (move layer down) were added from this same pinned package on 2026-12-06.

The existing G03 plan specifies Lucide as the icon direction; this framework uses a small static subset rather than adding another runtime package. The GitHub raw endpoint encountered TLS hostname validation failure; the npm registry artifact was fetched with normal certificate validation.

## DesignHub canvas image tools

The eight `image-tool-*.svg` files are original DesignHub drawings created on 2026-10-26, not part of the Lucide snapshot. They are optically drawn on a native 20 × 20 grid with 2-unit strokes, round caps/joins, and `currentColor` so the existing CSS masks supply hover, selected, disabled, and theme colors.

| Asset | Tool | Visual intent |
| --- | --- | --- |
| `image-tool-remove-background.svg` | 去除背景 / Remove background | Preserved subject inside a disappearing, segmented background frame |
| `image-tool-replace-background.svg` | 替换背景 / Replace background | Preserved subject and two opposing replacement arrows |
| `image-tool-inpaint.svg` | 局部重绘 / Inpaint | Paintbrush operating inside a bounded selection |
| `image-tool-expand.svg` | 扩展图片 / Expand image | Original image with outward arrows beyond opposite corners |
| `image-tool-smart-crop.svg` | 智能裁切 / Smart crop | Crop guides enclosing a subject focus point |
| `image-tool-upscale.svg` | 放大图像 / Upscale image | Image with a diagonal enlargement arrow |
| `image-tool-resize.svg` | 调整尺寸 / Resize | Image rectangle measured along width and height |
| `image-tool-remove-watermark.svg` | 移除水印 / Remove watermark | Simple eraser clearing a region inside an image frame |

The canvas image toolbar uses these dedicated assets. Its export and reference-removal actions use original `canvas-export.svg` and `canvas-remove-reference.svg` drawings with the same native 20 × 20 grid, 2-unit stroke, round caps/joins, and 2–18 coordinate bounds as the image tools. All rail actions share one 20px rendering size. The project menu retains its existing Lucide symbol.

Small-size refinement: rendered at their native 20px size, with fewer selection segments and no tiny watermark lettering or central landscape detail. The floating rail rounds its centered position to whole CSS pixels to avoid half-pixel translation softening the masks.
