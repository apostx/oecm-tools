#!/bin/sh
# Downloads the XML schemas of the ArchiMate 3.1 Model Exchange File Format and the table of
# allowed relationships, as Archi has them, into target/ next to this script. The export tests
# check the model file against them when OECM_ARCHIMATE_SCHEMAS names that directory.
set -eu
COMMIT=2e3c4235acce74aeeedba8026b7c721d16b0cf84
BASE="https://raw.githubusercontent.com/archimatetool/archi/$COMMIT"
TARGET="$(dirname "$0")/target"
mkdir -p "$TARGET"
for file in archimate3_Model.xsd archimate3_View.xsd archimate3_Diagram.xsd dc.xsd xml.xsd; do
  curl -fsSL "$BASE/org.opengroup.archimate.xmlexchange/xsd/$file" -o "$TARGET/$file"
done
curl -fsSL "$BASE/com.archimatetool.model/model/relationships.xml" -o "$TARGET/relationships.xml"
# The schemas import the XML namespace schema from the W3C; the copy next to them is used instead.
sed -i.bak 's#schemaLocation="http://www.w3.org/2001/xml.xsd"#schemaLocation="xml.xsd"#' \
  "$TARGET/archimate3_Model.xsd"
rm -f "$TARGET/archimate3_Model.xsd.bak"
