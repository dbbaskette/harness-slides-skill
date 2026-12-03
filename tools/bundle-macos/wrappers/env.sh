# Sourced by every Harness Slides bundle wrapper, after it sets $here to its own folder (the bundle's bin).
# Puts the bundle's tools first on PATH, so the unchanged runtime finds them by name, and points gcloud and
# poppler's font lookup at bundled files. Nothing here is written to the user's shell setup.
HARNESS_BUNDLE="$(cd "$here/.." && pwd -P)"
export HARNESS_BUNDLE
case ":${PATH:-}:" in
  *":$HARNESS_BUNDLE/bin:"*) ;;
  *) PATH="$HARNESS_BUNDLE/bin:${PATH:-/usr/bin:/bin:/usr/sbin:/sbin}" ;;
esac
export PATH
export CLOUDSDK_PYTHON="$HARNESS_BUNDLE/vendor/python/bin/python3"
export CLOUDSDK_COMPONENT_MANAGER_DISABLE_UPDATE_CHECK=1
export FONTCONFIG_FILE="$HARNESS_BUNDLE/vendor/poppler/etc/fonts/fonts.conf"
# Harness Brand finds Harness Slides here first, so branded work run with the bundled node uses this bundle's runtime.
export HARNESS_SLIDES_ROOT="$HARNESS_BUNDLE/runtime"
# LibreOffice is optional and not bundled (install.sh can download it). When soffice is not on PATH, use the app in
# /Applications or ~/Applications (HARNESS_BUNDLE_APPS_DIR, a test override, first): HARNESS_SOFFICE for Harness Slides,
# and its folder at the end of PATH for Harness Brand, which looks for soffice on PATH.
if [ -z "${HARNESS_SOFFICE:-}" ] && ! command -v soffice >/dev/null 2>&1; then
  for harness_app in ${HARNESS_BUNDLE_APPS_DIR:+"$HARNESS_BUNDLE_APPS_DIR/LibreOffice.app"} /Applications/LibreOffice.app "${HOME:-/nonexistent}/Applications/LibreOffice.app"; do
    if [ -x "$harness_app/Contents/MacOS/soffice" ]; then
      export HARNESS_SOFFICE="$harness_app/Contents/MacOS/soffice"
      PATH="$PATH:$harness_app/Contents/MacOS"; export PATH
      break
    fi
  done
  unset harness_app
fi
