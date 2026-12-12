#!/bin/bash
# Build ArunTech_Complete_Application_Latest.zip from the actual project root.
# Excludes: node_modules, .next build cache, .git, secrets (.env), logs,
# caches, and the staging directory itself.
set -e
PROJECT="/home/z/my-project/ArunTech"
STAGE="$PROJECT/.zipstage"
NAME="ArunTech_Complete_Application_Latest"
OUT="/home/z/my-project/download/$NAME.zip"

rm -rf "$STAGE"
mkdir -p "$STAGE/$NAME"

# Copy the entire project except excluded paths (dot-exact matches)
cd "$PROJECT"
tar -cf - \
  --exclude='./node_modules' \
  --exclude='./.next' \
  --exclude='./.git' \
  --exclude='./.env' \
  --exclude='./.zipstage' \
  --exclude='./tsconfig.tsbuildinfo' \
  --exclude='./next-env.d.ts' \
  --exclude='*.log' \
  --exclude='./dev.out.log' \
  . | tar -xf - -C "$STAGE/$NAME"

# Project documentation copies inside docs/
cp /home/z/my-project/download/PROJECT_COMPONENT_MAP.md "$STAGE/$NAME/docs/" 2>/dev/null || true
cp /home/z/my-project/download/REPORT_AND_CLIENT_INVENTORY.md "$STAGE/$NAME/docs/" 2>/dev/null || true
cp /home/z/my-project/download/RESTORATION_AUDIT.md "$STAGE/$NAME/docs/" 2>/dev/null || true

# Ship the PRISTINE committed database (exact GitHub state) in the ZIP.
# The live dev server keeps its runtime state (audit-log rows from testing);
# the export ships the committed data untouched.
cd "$PROJECT"
git show HEAD:db/custom.db > "$STAGE/$NAME/db/custom.db"

# Complete file inventory (inside the ZIP root)
cd "$STAGE/$NAME"
find . -type f | sort > FILE_INVENTORY.txt
find . -type f | wc -l > /tmp/inv_count.txt
find . -type d | wc -l > /tmp/dir_count.txt

# Build the ZIP
rm -f "$OUT"
cd "$STAGE"
zip -rq "$OUT" "$NAME"

echo "ZIP built: $OUT"
ls -lh "$OUT"
echo "staged files: $(cat /tmp/inv_count.txt) | staged dirs: $(cat /tmp/dir_count.txt)"
