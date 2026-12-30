# Copyright 2026 Christian Belmonte
# Distributed under the terms of the MIT License

EAPI=8

inherit unpacker xdg

DESCRIPTION="Desktop utility suite for testing REST/SOAP APIs, exploring & migrating databases, running scripts, and syncing remote files"
HOMEPAGE="https://github.com/mauvesce/astrolabe"
SRC_URI="
	amd64? ( https://github.com/mauvesce/astrolabe/releases/download/v${PV}/Astrolabe_${PV}_amd64.deb -> ${P}-amd64.deb )
"

S="${WORKDIR}"

LICENSE="MIT"
SLOT="0"
KEYWORDS="~amd64"

# CRITICAL: Do not strip! astrolabe-server is a Bun standalone binary with an
# appended JS bundle that stripping would corrupt.
RESTRICT="strip mirror"

RDEPEND="
	dev-libs/libayatana-appindicator
	gnome-base/librsvg:2
	net-libs/webkit-gtk:4.1
	x11-libs/gtk+:3
"

BDEPEND="
	app-arch/xz-utils
"

QA_PREBUILT="
	usr/bin/astrolabe-desktop
	usr/bin/astrolabe-server
"

src_unpack() {
	unpack_deb "${A}"
}

src_install() {
	cp -a "${S}/usr" "${ED}/" || die "Failed to copy package files"

	if [[ -d "${ED}/usr/bin" ]]; then
		fperms 0755 /usr/bin/astrolabe-desktop /usr/bin/astrolabe-server
	fi
}

pkg_postinst() {
	xdg_pkg_postinst
	elog "Optional: install gnome-extra/zenity or kde-apps/kdialog for the native folder picker dialog."
}

pkg_postrm() {
	xdg_pkg_postrm
}
