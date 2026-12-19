package app

import (
	"github.com/jm-vivo/zbin-chrom/internal/core"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

// Cyanotype Archive (蓝晒藏书馆) dual theme system:
// Light: 羊皮纸蓝晒 (Warm Parchment × Prussian Cyanotype Blue)
// Dark:  午夜蓝晒 (Midnight Cyanotype Plate × Warm Ivory)

func LightCyanotypeTheme() *ui.Theme {
	t := *ui.LightTheme()
	t.Dark = false
	t.Background = s.Hex("#F8F2E4")
	t.Surface = s.Hex("#FBF7EC")
	t.SurfaceHover = s.Hex("#EFE5CE")
	t.SurfacePressed = s.Hex("#E6D9BD")
	t.Border = s.Hex("#D4C7AA")
	t.BorderStrong = s.Hex("#B8A885")
	t.Text = s.Hex("#0A2B63")
	t.TextMuted = s.Hex("#4A6594")
	t.Accent = s.Hex("#083884")
	t.AccentHover = s.Hex("#0C439E")
	t.AccentPressed = s.Hex("#062B66")
	t.AccentText = s.Hex("#F6ECD8")
	t.InactiveAccent = s.Hex("#5E79A8")
	t.Danger = s.Hex("#A61B1B")
	t.Warning = s.Hex("#B45309")
	t.Success = s.Hex("#166534")
	t.Selection = s.Hex("#DCE5F4")
	t.Focus = s.Hex("#083884")
	t.Inverse = s.Hex("#06204D")
	t.InverseText = s.Hex("#F4E8D0")
	t.Scrollbar = s.RGBA(8, 56, 132, 0.28)
	t.Radius = 3
	t.FontSize = 13
	t.Spacing = 4
	return &t
}

func DarkCyanotypeTheme() *ui.Theme {
	t := *ui.DarkTheme()
	t.Dark = true
	t.Background = s.Hex("#06204D")
	t.Surface = s.Hex("#082D6B")
	t.SurfaceHover = s.Hex("#0E3C88")
	t.SurfacePressed = s.Hex("#14489E")
	t.Border = s.Hex("#1D4B96")
	t.BorderStrong = s.Hex("#2F62B5")
	t.Text = s.Hex("#F4E8D0")
	t.TextMuted = s.Hex("#9FB5DA")
	t.Accent = s.Hex("#EBD9B7")
	t.AccentHover = s.Hex("#F4E8D0")
	t.AccentPressed = s.Hex("#D6C098")
	t.AccentText = s.Hex("#06204D")
	t.InactiveAccent = s.Hex("#7E97BF")
	t.Danger = s.Hex("#F87171")
	t.Warning = s.Hex("#FBBF24")
	t.Success = s.Hex("#6EE7B7")
	t.Selection = s.Hex("#13428F")
	t.Focus = s.Hex("#EBD9B7")
	t.Inverse = s.Hex("#F8F2E4")
	t.InverseText = s.Hex("#06204D")
	t.Scrollbar = s.RGBA(244, 232, 208, 0.25)
	t.Radius = 3
	t.FontSize = 13
	t.Spacing = 4
	return &t
}

// SidebarCyanotypeTheme provides the signature deep Prussian blue archive column.
func SidebarCyanotypeTheme(dark bool) *ui.Theme {
	t := *DarkCyanotypeTheme()
	if !dark {
		t.Background = s.Hex("#083884")
		t.Surface = s.Hex("#0C439E")
		t.SurfaceHover = s.Hex("#124EB0")
		t.SurfacePressed = s.Hex("#1859C2")
		t.Border = s.Hex("#1C4EA3")
		t.Selection = s.Hex("#144CA8")
	} else {
		t.Background = s.Hex("#04183B")
		t.Surface = s.Hex("#082557")
		t.SurfaceHover = s.Hex("#0D3373")
		t.SurfacePressed = s.Hex("#13418F")
		t.Border = s.Hex("#183E80")
		t.Selection = s.Hex("#0E3578")
	}
	t.Text = s.Hex("#F4E8D0")
	t.TextMuted = s.Hex("#A8BEE3")
	t.Accent = s.Hex("#F4E8D0")
	t.AccentText = s.Hex("#06204D")
	t.Radius = 3
	return &t
}

// Adaptive archival pigment colors for each Chromium browser.
var (
	colorChrome   = s.LightDark(s.Hex("#1A5FB4"), s.Hex("#60A5FA"))
	colorEdge     = s.LightDark(s.Hex("#0D7A6E"), s.Hex("#34D399"))
	colorBrave    = s.LightDark(s.Hex("#C94A1E"), s.Hex("#FB923C"))
	colorArc      = s.LightDark(s.Hex("#5B46B8"), s.Hex("#A78BFA"))
	colorVivaldi  = s.LightDark(s.Hex("#B83333"), s.Hex("#F87171"))
	colorChromium = s.LightDark(s.Hex("#4F6D9A"), s.Hex("#93C5FD"))
	colorStar     = s.LightDark(s.Hex("#C88A1E"), s.Hex("#F5B942"))

	// Shared font families (macOS system serif + mono with graceful fallbacks).
	serifFont = "Georgia"
	monoFont  = "Menlo"
)

func browserColor(kind core.BrowserKind) s.Color {
	switch kind {
	case core.BrowserChrome:
		return colorChrome
	case core.BrowserEdge:
		return colorEdge
	case core.BrowserBrave:
		return colorBrave
	case core.BrowserArc:
		return colorArc
	case core.BrowserVivaldi:
		return colorVivaldi
	default:
		return colorChromium
	}
}

// Reusable Cyanotype Archive style bundles (decoded once at startup).
var (
	stFill = s.Of(s.Width(s.Fill), s.Height(s.Fill))

	stCard = s.Of(
		s.Background(s.Palette.Surface),
		s.BorderWidth(1),
		s.BorderColor(s.Palette.Border),
		s.Radius(3),
	)

	stCardAccent = s.Of(
		s.Background(s.Palette.Surface),
		s.BorderWidth(1),
		s.BorderColor(s.Palette.Accent.Alpha(0.45)),
		s.Radius(3),
	)

	stEyebrow = s.Of(
		s.Font(serifFont),
		s.FontSize(11),
		s.FontWeight(s.Semibold),
		s.LetterSpacing(1.2),
		s.TextColor(s.Palette.Accent),
	)

	stEyebrowRule = s.Of(
		s.Width(22),
		s.Height(1),
		s.Background(s.Palette.Accent.Alpha(0.45)),
	)

	stSidebarEyebrow = s.Of(
		s.Font(serifFont),
		s.FontSize(11),
		s.FontWeight(s.Semibold),
		s.LetterSpacing(1.2),
		s.TextColor(s.Palette.TextMuted),
	)

	stSidebarRule = s.Of(
		s.Width(20),
		s.Height(1),
		s.Background(s.Palette.TextMuted.Alpha(0.5)),
	)

	stSerifTitle = s.Of(
		s.Font(serifFont),
		s.FontSize(17),
		s.FontWeight(s.Semibold),
		s.TextColor(s.Palette.Text),
	)

	stMonoSmall = s.Of(
		s.Font(monoFont),
		s.FontSize(11),
		s.TextColor(s.Palette.TextMuted),
	)

	stMutedItalic = s.Of(
		s.FontSize(11.5),
		s.Italic(true),
		s.TextColor(s.Palette.TextMuted),
	)

	stBadgePill = s.Of(
		s.Direction(s.Horizontal),
		s.Align(s.Center),
		s.Gap(5),
		s.Padding(2, 7),
		s.Radius(3),
		s.BorderWidth(1),
		s.BorderColor(s.Palette.Border),
		s.Background(s.Palette.Surface),
	)

	stBadgeAccent = s.Of(
		s.Direction(s.Horizontal),
		s.Align(s.Center),
		s.Gap(5),
		s.Padding(2, 7),
		s.Radius(3),
		s.BorderWidth(1),
		s.BorderColor(s.Palette.Accent.Alpha(0.35)),
		s.Background(s.Palette.Selection),
	)

	stBadgeWarn = s.Of(
		s.Direction(s.Horizontal),
		s.Align(s.Center),
		s.Gap(5),
		s.Padding(2, 7),
		s.Radius(3),
		s.BorderWidth(1),
		s.BorderColor(s.Palette.Warning.Alpha(0.45)),
		s.Background(s.Palette.Warning.Alpha(0.10)),
	)

	stBadgeDanger = s.Of(
		s.Direction(s.Horizontal),
		s.Align(s.Center),
		s.Gap(5),
		s.Padding(2, 7),
		s.Radius(3),
		s.BorderWidth(1),
		s.BorderColor(s.Palette.Danger.Alpha(0.45)),
		s.Background(s.Palette.Danger.Alpha(0.10)),
	)

	stKbd = s.Of(
		s.Padding(1, 5),
		s.Radius(3),
		s.BorderWidth(1),
		s.BorderColor(s.Palette.Border),
		s.Background(s.Palette.Background),
		s.Font(monoFont),
		s.FontSize(10.5),
		s.TextColor(s.Palette.TextMuted),
	)

	stGhostBtn = s.Of(
		s.Padding(4, 9),
		s.Radius(3),
		s.Background(s.Transparent),
		s.BorderWidth(0),
		s.TextColor(s.Palette.Text),
		s.Hover(s.Background(s.Palette.SurfaceHover)),
		s.Pressed(s.Background(s.Palette.SurfacePressed)),
		s.Cursor(s.CursorPointer),
	)

	stChip = s.Of(
		s.Padding(3, 8),
		s.Radius(3),
		s.BorderWidth(1),
		s.BorderColor(s.Palette.Border),
		s.Background(s.Palette.Surface),
		s.TextColor(s.Palette.Text),
		s.FontSize(11.5),
		s.Hover(s.Background(s.Palette.SurfaceHover)),
		s.Cursor(s.CursorPointer),
	)

	stChipActive = s.Of(
		s.Padding(3, 8),
		s.Radius(3),
		s.BorderWidth(1),
		s.BorderColor(s.Palette.Accent),
		s.Background(s.Palette.Accent),
		s.TextColor(s.Palette.AccentText),
		s.FontSize(11.5),
		s.Hover(s.Background(s.Palette.AccentHover)),
		s.Cursor(s.CursorPointer),
	)
)

func sourceDot(kind core.BrowserKind, size float32) {
	ui.Box().Style(
		s.Width(size),
		s.Height(size),
		s.Radius(size/2),
		s.Background(browserColor(kind)),
		s.Shrink(0),
	)
}
