# QTI schema sources

The schema test fetches these files into `test/.cache/qti` and pins their SHA-256 digests in `src/core/formats/qti-schema.spec.ts`:

- https://www.imsglobal.org/xsd/imsqti_v2p1.xsd
- https://www.imsglobal.org/xsd/imscp_v1p1.xsd

Their notices identify IMS Global Learning Consortium as copyright holder and describe license-registration conditions for redistribution. The files are not vendored here. Schema imports are fetched recursively from their declared locations for validation. The test also downloads the IMS sample items distributed by [oat-sa/qti-sdk](https://github.com/oat-sa/qti-sdk/tree/master/test/samples/ims/items/2_1_1); these are pinned in the test and are not redistributed here.
