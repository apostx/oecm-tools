# PROV-O and DQV

The classes and properties of [PROV-O](https://www.w3.org/TR/prov-o/) (W3C Recommendation of 2013)
and of the [Data Quality Vocabulary](https://www.w3.org/TR/vocab-dqv/) (W3C Working Group Note of
2016), from the W3C namespace documents as `@vocabulary/prov` and `@vocabulary/dqv` 1.0.6 publish
them (W3C Software and Document License). Only their types, classes, domains, ranges and
categories are kept; `prov-o.nq` has the terms that PROV-O defines, not those of PROV-Dictionary,
PROV-Links or PROV-AQ. The tests of the PROV-O export check that the file uses these terms as they
are defined, and the coverage test checks the matrix against them.
