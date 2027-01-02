# Changelog

## [3.2.1](https://github.com/mashiro/otelop/compare/v3.2.0...v3.2.1) (2027-01-02)


### Bug Fixes

* **deps:** update all non-major dependencies ([#585](https://github.com/mashiro/otelop/issues/585)) ([356e33c](https://github.com/mashiro/otelop/commit/356e33cc16a522085ee61450d23c702d479bca54))
* **deps:** update all non-major dependencies ([#588](https://github.com/mashiro/otelop/issues/588)) ([2b038b9](https://github.com/mashiro/otelop/commit/2b038b925d9177c8b5c1cd90f296dc41469d5d82))
* **deps:** update all non-major dependencies ([#590](https://github.com/mashiro/otelop/issues/590)) ([68adbfa](https://github.com/mashiro/otelop/commit/68adbfaf14a5c0947fffcadb0f01d673f681e204))
* **deps:** update all non-major dependencies ([#592](https://github.com/mashiro/otelop/issues/592)) ([33fe933](https://github.com/mashiro/otelop/commit/33fe933da49db9148eb8353ebaf6db53011e00d9))
* **deps:** update all non-major dependencies ([#593](https://github.com/mashiro/otelop/issues/593)) ([39d1122](https://github.com/mashiro/otelop/commit/39d1122986f3f813ff64881986064704aff2aafa))
* **deps:** update all non-major dependencies ([#595](https://github.com/mashiro/otelop/issues/595)) ([8fea701](https://github.com/mashiro/otelop/commit/8fea70106ad3f41850cbb933917b072ccca7e718))
* **deps:** update dependency @tanstack/react-router to v1.172.1 ([#586](https://github.com/mashiro/otelop/issues/586)) ([ce4bce1](https://github.com/mashiro/otelop/commit/ce4bce1cb4eb1f76a47a7f966de3092024367290))
* **deps:** update module github.com/urfave/cli/v3 to v3.16.1 ([#583](https://github.com/mashiro/otelop/issues/583)) ([df4cb7c](https://github.com/mashiro/otelop/commit/df4cb7c56c30d83e33e7c444e368bab1b61dd8d3))

## [3.2.0](https://github.com/mashiro/otelop/compare/v3.1.0...v3.2.0) (2026-12-22)


### Features

* **self-telemetry:** configure signals independently and monitor write queue drops ([#567](https://github.com/mashiro/otelop/issues/567)) ([f7b696e](https://github.com/mashiro/otelop/commit/f7b696e9e62d3f56eab5378b863f1dfc33f1f3aa))


### Bug Fixes

* **deps:** update all non-major dependencies ([#560](https://github.com/mashiro/otelop/issues/560)) ([5a5e3ba](https://github.com/mashiro/otelop/commit/5a5e3bae0143e3b6973394e1fa7f9a0e604684a2))
* **deps:** update all non-major dependencies ([#565](https://github.com/mashiro/otelop/issues/565)) ([f8ffc1c](https://github.com/mashiro/otelop/commit/f8ffc1cbfe7b0986d72276c91064925bcba50e34))
* **deps:** update all non-major dependencies ([#570](https://github.com/mashiro/otelop/issues/570)) ([de32abb](https://github.com/mashiro/otelop/commit/de32abbbd41270be949284c64c3422f98010052a))
* **deps:** update all non-major dependencies ([#571](https://github.com/mashiro/otelop/issues/571)) ([fd9ca2b](https://github.com/mashiro/otelop/commit/fd9ca2bf1cc00ceb842d493272f042873dbcd3ed))
* **deps:** update all non-major dependencies ([#577](https://github.com/mashiro/otelop/issues/577)) ([d73ebf7](https://github.com/mashiro/otelop/commit/d73ebf7a7e5f76f094213d3eb344919ad5f1efd0))
* **deps:** update all non-major dependencies ([#581](https://github.com/mashiro/otelop/issues/581)) ([1c30026](https://github.com/mashiro/otelop/commit/1c30026691b1cce090d9ffc79b07b3a47349e0c2))
* **deps:** update module go.opentelemetry.io/collector/receiver/otlpreceiver to v1 ([#562](https://github.com/mashiro/otelop/issues/562)) ([2d81163](https://github.com/mashiro/otelop/commit/2d811632e47bce7ca3e43ce96ee8cc4c39875148))
* **deps:** update module google.golang.org/grpc to v1.86.0 ([#568](https://github.com/mashiro/otelop/issues/568)) ([7b57fda](https://github.com/mashiro/otelop/commit/7b57fda52b932645f835e622ae53f76d7a3555f8))
* **deps:** update opentelemetry-collector ([#561](https://github.com/mashiro/otelop/issues/561)) ([8507877](https://github.com/mashiro/otelop/commit/850787747b2d4847937406c43200f7f882a8f87f))
* **store:** detect restarts of cumulative metrics and difference exponential buckets by index ([#578](https://github.com/mashiro/otelop/issues/578)) ([80df395](https://github.com/mashiro/otelop/commit/80df395df19aa34d3d4aa6f6b23187bc4d509459))

## [3.1.0](https://github.com/mashiro/otelop/compare/v3.0.3...v3.1.0) (2026-12-12)


### Features

* **frontend:** browse traces, metrics, and logs across all services ([#557](https://github.com/mashiro/otelop/issues/557)) ([1d288b5](https://github.com/mashiro/otelop/commit/1d288b5bd868f86b82a4602f0090d8649a8cfafa))

## [3.0.3](https://github.com/mashiro/otelop/compare/v3.0.2...v3.0.3) (2026-12-12)


### Performance Improvements

* **storage:** reduce allocations during metric conversion ([#552](https://github.com/mashiro/otelop/issues/552)) ([b28485d](https://github.com/mashiro/otelop/commit/b28485d0a002e62824d9c5588397a963b47abb5e))
* **storage:** streamline writes for recurring metric series ([#554](https://github.com/mashiro/otelop/issues/554)) ([a2ed64d](https://github.com/mashiro/otelop/commit/a2ed64d080c4e392c71053e487f0051f5ba4bce7))
* **storage:** write metric metadata directly with DuckDB query appenders ([#555](https://github.com/mashiro/otelop/issues/555)) ([06de45c](https://github.com/mashiro/otelop/commit/06de45c5f5a354e15f0142e90a234adc6d18e3f4))

## [3.0.2](https://github.com/mashiro/otelop/compare/v3.0.1...v3.0.2) (2026-12-12)


### Bug Fixes

* **deps:** update all non-major dependencies ([#526](https://github.com/mashiro/otelop/issues/526)) ([888728a](https://github.com/mashiro/otelop/commit/888728aef6fd4302be6622fc295c092f796784ac))
* **deps:** update all non-major dependencies ([#530](https://github.com/mashiro/otelop/issues/530)) ([12d2771](https://github.com/mashiro/otelop/commit/12d27718210fa0fdb1c7aed20ae7ecdc09e564f3))
* **deps:** update all non-major dependencies ([#533](https://github.com/mashiro/otelop/issues/533)) ([701669d](https://github.com/mashiro/otelop/commit/701669d5a55e9cff64b0aeefaba7e254a69e6941))
* **deps:** update all non-major dependencies ([#538](https://github.com/mashiro/otelop/issues/538)) ([ce0140f](https://github.com/mashiro/otelop/commit/ce0140f92ca33e96b931f85a61b88178c98e3d8a))
* **deps:** update all non-major dependencies ([#539](https://github.com/mashiro/otelop/issues/539)) ([13fc676](https://github.com/mashiro/otelop/commit/13fc67602fd2d3fee45aae083c1e61c828d61c08))
* **deps:** update all non-major dependencies ([#541](https://github.com/mashiro/otelop/issues/541)) ([d27606a](https://github.com/mashiro/otelop/commit/d27606afd5b505749be006db0e228ab0e1032170))
* **deps:** update all non-major dependencies ([#549](https://github.com/mashiro/otelop/issues/549)) ([0a1f56d](https://github.com/mashiro/otelop/commit/0a1f56d81ea994f4fe46e3cd162deb1f7b627fb1))
* **deps:** update module github.com/coder/websocket to v1.8.16 ([#546](https://github.com/mashiro/otelop/issues/546)) ([238f621](https://github.com/mashiro/otelop/commit/238f621def55494a1527cdd1dd8615105abf6a9c))
* **deps:** update opentelemetry-go ([#536](https://github.com/mashiro/otelop/issues/536)) ([0a34221](https://github.com/mashiro/otelop/commit/0a342210b5864d6e0989e8c3692d589b1a57b9fb))
* **deps:** update opentelemetry-go ([#540](https://github.com/mashiro/otelop/issues/540)) ([c52d49f](https://github.com/mashiro/otelop/commit/c52d49fc7676218bfd75959e9a3fa48e17816d60))
* **graphql:** expose schema descriptions through introspection and clarify pagination limits ([#550](https://github.com/mashiro/otelop/issues/550)) ([211e0d0](https://github.com/mashiro/otelop/commit/211e0d0dc04586f8b3ff68208c5d518ee12cd70d))

## [3.0.1](https://github.com/mashiro/otelop/compare/v3.0.0...v3.0.1) (2026-12-03)


### Bug Fixes

* **deps:** update all non-major dependencies ([#515](https://github.com/mashiro/otelop/issues/515)) ([ffdfda7](https://github.com/mashiro/otelop/commit/ffdfda73b21928f8fb3c00353fda24326fa33dc3))
* **frontend:** improve mobile details and virtualize trace waterfalls ([#522](https://github.com/mashiro/otelop/issues/522)) ([e10a5de](https://github.com/mashiro/otelop/commit/e10a5defc8be92d2116c03edb05245e74e52f24f))
* **frontend:** prevent layout shifts when switching service tabs ([#520](https://github.com/mashiro/otelop/issues/520)) ([c8ff8e5](https://github.com/mashiro/otelop/commit/c8ff8e5f67408b665a0fbbf8df20f38f2f48430c))
* **frontend:** simplify the service summary empty state ([#524](https://github.com/mashiro/otelop/issues/524)) ([9766272](https://github.com/mashiro/otelop/commit/976627272becf8cbadbe7f5d48604d9e2759a3e6))
* **frontend:** suppress Chrome translation prompts ([#523](https://github.com/mashiro/otelop/issues/523)) ([aed9c3a](https://github.com/mashiro/otelop/commit/aed9c3ab7503b6a9a27703189a5cc84821771cf7))


### Performance Improvements

* reduce telemetry ingestion and GraphQL query overhead ([#525](https://github.com/mashiro/otelop/issues/525)) ([5c50231](https://github.com/mashiro/otelop/commit/5c502318d845a9e538b4095c3461f2e598932dfa))

## [3.0.0](https://github.com/mashiro/otelop/compare/v2.5.4...v3.0.0) (2026-12-02)


### Features

* add a service map derived from trace spans ([#514](https://github.com/mashiro/otelop/issues/514)) ([625fe93](https://github.com/mashiro/otelop/commit/625fe9336d3b657e3fa3a6c6ef19219a6e81861f))
* add a services list and a per-service APM summary ([4598432](https://github.com/mashiro/otelop/commit/45984322a62e990e705a914462b9e1d697be88f9))
* **cli:** add a query command and align the investigation guide with the GraphQL API ([#518](https://github.com/mashiro/otelop/issues/518)) ([95a2fe5](https://github.com/mashiro/otelop/commit/95a2fe53d349e96e5c36e78a0a93d6172174fb3a))
* **exporters:** replace [proxy] with named [exporters.&lt;name&gt;] tables ([#502](https://github.com/mashiro/otelop/issues/502)) ([b330b55](https://github.com/mashiro/otelop/commit/b330b5521ebc0df0a2217d95711512f93349620d))


### Bug Fixes

* **cli:** keep brackets around IPv6 loopback addresses ([#517](https://github.com/mashiro/otelop/issues/517)) ([de2db6d](https://github.com/mashiro/otelop/commit/de2db6d5c874e085f1d13a5f55129d3cdd10694f))
* **deps:** update all non-major dependencies ([#501](https://github.com/mashiro/otelop/issues/501)) ([bac7ac8](https://github.com/mashiro/otelop/commit/bac7ac8c08da3b467842a9be7861fb59b11c44d6))
* **deps:** update all non-major dependencies ([#504](https://github.com/mashiro/otelop/issues/504)) ([86c2b71](https://github.com/mashiro/otelop/commit/86c2b71fa5144cc84567c479e5a51b4c38f8a360))
* **deps:** update all non-major dependencies ([#505](https://github.com/mashiro/otelop/issues/505)) ([b406e19](https://github.com/mashiro/otelop/commit/b406e19ab041208cf4d110c8509019ac6d4fc0bc))
* **deps:** update all non-major dependencies ([#507](https://github.com/mashiro/otelop/issues/507)) ([db947b6](https://github.com/mashiro/otelop/commit/db947b62e3fa7e1e99fea3fca57960dce11be502))
* **deps:** update all non-major dependencies ([#509](https://github.com/mashiro/otelop/issues/509)) ([82e30ef](https://github.com/mashiro/otelop/commit/82e30ef871cd27d27f05882f60b4c273cb901026))
* **deps:** update all non-major dependencies ([#510](https://github.com/mashiro/otelop/issues/510)) ([3b0be99](https://github.com/mashiro/otelop/commit/3b0be996348d9ce9aef21af476f2a21b5916e55e))
* **deps:** update dependency @tanstack/react-query to v5.108.1 ([#499](https://github.com/mashiro/otelop/issues/499)) ([fa79974](https://github.com/mashiro/otelop/commit/fa799742f1f48e6c2007fa2e5798076e5c922df7))
* **deps:** update dependency lucide-react to v1.76.0 ([#497](https://github.com/mashiro/otelop/issues/497)) ([5d38047](https://github.com/mashiro/otelop/commit/5d380471c18ade1f917dd4456c283b3ff461dcd5))
* **deps:** update opentelemetry-collector ([#506](https://github.com/mashiro/otelop/issues/506)) ([779a522](https://github.com/mashiro/otelop/commit/779a522d67e2ff4a1fea649c5ed4105be50e76b4))
* **graphql:** report status timestamps in UTC and keep nextSweepAt in the future ([#516](https://github.com/mashiro/otelop/issues/516)) ([386aebd](https://github.com/mashiro/otelop/commit/386aebdcb7500838a69bb4859bfdc5c6565178a7))

## [2.5.4](https://github.com/mashiro/otelop/compare/v2.5.3...v2.5.4) (2026-11-21)


### Bug Fixes

* **deps:** update dependency lucide-react to v1.75.0 ([#492](https://github.com/mashiro/otelop/issues/492)) ([395790c](https://github.com/mashiro/otelop/commit/395790c5bf1c51123c99232370fa4bb10c3e02a8))
* **storage:** enforce max_size against used blocks instead of file size ([#493](https://github.com/mashiro/otelop/issues/493)) ([3679d04](https://github.com/mashiro/otelop/commit/3679d042bb0f9d21dbebe4b7ad4888b4293bd123))


### Performance Improvements

* **storage:** stop metric queries from scanning full retained history ([#494](https://github.com/mashiro/otelop/issues/494)) ([81d481b](https://github.com/mashiro/otelop/commit/81d481bb388245676039e38755bac333c181792e))

## [2.5.3](https://github.com/mashiro/otelop/compare/v2.5.2...v2.5.3) (2026-11-20)


### Bug Fixes

* **deps:** update all non-major dependencies ([#457](https://github.com/mashiro/otelop/issues/457)) ([06484a1](https://github.com/mashiro/otelop/commit/06484a1e26490378a42557d0dc433c94bca180f3))
* **deps:** update all non-major dependencies ([#460](https://github.com/mashiro/otelop/issues/460)) ([893b1cf](https://github.com/mashiro/otelop/commit/893b1cff87e0d93804d0958d6353101d1501ad50))
* **deps:** update all non-major dependencies ([#466](https://github.com/mashiro/otelop/issues/466)) ([8f5e160](https://github.com/mashiro/otelop/commit/8f5e1608ccc53d2f7e54b12cb6885437b5a96095))
* **deps:** update all non-major dependencies ([#474](https://github.com/mashiro/otelop/issues/474)) ([50c1071](https://github.com/mashiro/otelop/commit/50c1071e424db2e25fcac783015581c1cbbcc95e))
* **deps:** update all non-major dependencies ([#475](https://github.com/mashiro/otelop/issues/475)) ([6daa1ea](https://github.com/mashiro/otelop/commit/6daa1ea010fe8ee725034b3c9ba9b9502e9e7f93))
* **deps:** update all non-major dependencies ([#485](https://github.com/mashiro/otelop/issues/485)) ([9a7eaa6](https://github.com/mashiro/otelop/commit/9a7eaa69e38e8f8d7d98005cc14eb0a047896569))
* **deps:** update dependency jotai to v3.0.2 ([#470](https://github.com/mashiro/otelop/issues/470)) ([aa7b5de](https://github.com/mashiro/otelop/commit/aa7b5def766ac0d707cf11cdcf2b8440c3ab7088))
* **deps:** update dependency lucide-react to v1.73.0 ([#481](https://github.com/mashiro/otelop/issues/481)) ([0b2020f](https://github.com/mashiro/otelop/commit/0b2020f977334070fe51689c4d1f92220089c319))
* **deps:** update module github.com/graph-gophers/graphql-go to v1.11.1 ([#483](https://github.com/mashiro/otelop/issues/483)) ([f10690e](https://github.com/mashiro/otelop/commit/f10690e4ce611ec119b52ead975b804b3acc7169))
* **deps:** update opentelemetry-collector ([#467](https://github.com/mashiro/otelop/issues/467)) ([4c40306](https://github.com/mashiro/otelop/commit/4c40306c5e3e40993dfce615b586fff11ec276dc))

## [2.5.2](https://github.com/mashiro/otelop/compare/v2.5.1...v2.5.2) (2026-11-06)


### Bug Fixes

* **cli:** start macOS login item through a launcher wrapper ([#456](https://github.com/mashiro/otelop/issues/456)) ([0409c8a](https://github.com/mashiro/otelop/commit/0409c8adefd1ebba038b887704d278a6a99df66e))
* **deps:** update all non-major dependencies ([#450](https://github.com/mashiro/otelop/issues/450)) ([241b9b7](https://github.com/mashiro/otelop/commit/241b9b7c6ceb0a7df171e7fc2d404e37f708e608))

## [2.5.1](https://github.com/mashiro/otelop/compare/v2.5.0...v2.5.1) (2026-11-06)


### Bug Fixes

* **cli:** register login startup through a version manager shim ([#452](https://github.com/mashiro/otelop/issues/452)) ([a5e858d](https://github.com/mashiro/otelop/commit/a5e858dd2c770813c0be1f6320ae309c03bd090c))

## [2.5.0](https://github.com/mashiro/otelop/compare/v2.4.0...v2.5.0) (2026-11-05)


### Features

* **cli:** add login startup registration ([#449](https://github.com/mashiro/otelop/issues/449)) ([bd9edc5](https://github.com/mashiro/otelop/commit/bd9edc50082438f4b83bc07caf8ff5dcfd632660))


### Bug Fixes

* **deps:** update all non-major dependencies ([#410](https://github.com/mashiro/otelop/issues/410)) ([bfcdeca](https://github.com/mashiro/otelop/commit/bfcdeca8859b509eb31ae8ee0301bffd5bb3e7b7))
* **deps:** update all non-major dependencies ([#411](https://github.com/mashiro/otelop/issues/411)) ([e2be575](https://github.com/mashiro/otelop/commit/e2be57551790e684286424e19923bef39a5250b2))
* **deps:** update all non-major dependencies ([#413](https://github.com/mashiro/otelop/issues/413)) ([fb13bac](https://github.com/mashiro/otelop/commit/fb13bac1054f281c3d103799d4d02616fd71edb5))
* **deps:** update all non-major dependencies ([#420](https://github.com/mashiro/otelop/issues/420)) ([a3cc07a](https://github.com/mashiro/otelop/commit/a3cc07ae564a6744895d6f3e5e80277f16e07bab))
* **deps:** update all non-major dependencies ([#425](https://github.com/mashiro/otelop/issues/425)) ([969cbeb](https://github.com/mashiro/otelop/commit/969cbebbd6041ae199eb11721d45229fefbe4cff))
* **deps:** update all non-major dependencies ([#426](https://github.com/mashiro/otelop/issues/426)) ([24e2912](https://github.com/mashiro/otelop/commit/24e2912f6c27d24a676dc09300fc0db2912db80c))
* **deps:** update all non-major dependencies ([#428](https://github.com/mashiro/otelop/issues/428)) ([5422e07](https://github.com/mashiro/otelop/commit/5422e070a988c324f9749a7ff158982c65ce2c8a))
* **deps:** update all non-major dependencies ([#431](https://github.com/mashiro/otelop/issues/431)) ([ffa2efa](https://github.com/mashiro/otelop/commit/ffa2efa0d3c585051102d3f25d967698f95092d7))
* **deps:** update all non-major dependencies ([#439](https://github.com/mashiro/otelop/issues/439)) ([8db6f6c](https://github.com/mashiro/otelop/commit/8db6f6c6c88bd6e452819ac9bbcdb894cc8ad7dd))
* **deps:** update all non-major dependencies ([#442](https://github.com/mashiro/otelop/issues/442)) ([ab16ea6](https://github.com/mashiro/otelop/commit/ab16ea66981e6cf6c7361bf58fc9ac7d7360a7fb))
* **deps:** update all non-major dependencies ([#443](https://github.com/mashiro/otelop/issues/443)) ([61fe63f](https://github.com/mashiro/otelop/commit/61fe63fa8c697c8867c9e163b9729d83c411604d))
* **deps:** update all non-major dependencies ([#444](https://github.com/mashiro/otelop/issues/444)) ([f44aa37](https://github.com/mashiro/otelop/commit/f44aa37c7f8d0e66d99bda424dbe912e6c941cb4))
* **deps:** update all non-major dependencies ([#447](https://github.com/mashiro/otelop/issues/447)) ([a571e8d](https://github.com/mashiro/otelop/commit/a571e8df383245312d736c0879715d019d9f29d3))
* **deps:** update dependency @tanstack/react-query to v5.104.3 ([#415](https://github.com/mashiro/otelop/issues/415)) ([625997f](https://github.com/mashiro/otelop/commit/625997f47a0f3118751af31507f53d8dc82a77dc))
* **deps:** update dependency @tanstack/react-query to v5.105.0 ([#436](https://github.com/mashiro/otelop/issues/436)) ([cebad1c](https://github.com/mashiro/otelop/commit/cebad1cc22321de338afaa1d99d471dad23f4d4c))
* **deps:** update dependency @tanstack/react-query to v5.105.1 ([#446](https://github.com/mashiro/otelop/issues/446)) ([9f800da](https://github.com/mashiro/otelop/commit/9f800da97e05a55aaab95683f207a9a4ca3e9892))
* **deps:** update dependency @tanstack/react-router to v1.170.44 ([#408](https://github.com/mashiro/otelop/issues/408)) ([4adb7f4](https://github.com/mashiro/otelop/commit/4adb7f4de45539768b680ae803967373373d0c0a))
* **deps:** update dependency lucide-react to v1.63.0 ([#441](https://github.com/mashiro/otelop/issues/441)) ([3669b5a](https://github.com/mashiro/otelop/commit/3669b5a25a6b0d1323d3fb23143181756d648477))
* **deps:** update module github.com/duckdb/duckdb-go/v2 to v2.20000.0 ([#430](https://github.com/mashiro/otelop/issues/430)) ([35b08ad](https://github.com/mashiro/otelop/commit/35b08ad1407ea0dce56e946dea229e2132612361))
* **deps:** update opentelemetry-collector ([#412](https://github.com/mashiro/otelop/issues/412)) ([680d4b4](https://github.com/mashiro/otelop/commit/680d4b418946c130fd2903ee0c004aadf391425d))
* **deps:** update opentelemetry-collector ([#437](https://github.com/mashiro/otelop/issues/437)) ([8a9765d](https://github.com/mashiro/otelop/commit/8a9765d08ae753d22abab27a4be82085882074ff))
* **store:** use a completion channel for sync barriers ([#424](https://github.com/mashiro/otelop/issues/424)) ([063ba37](https://github.com/mashiro/otelop/commit/063ba376f6cf468c341026239a8b3e21d0c78f42))

## [2.4.0](https://github.com/mashiro/otelop/compare/v2.3.0...v2.4.0) (2026-10-15)


### Features

* **frontend:** improve and unify telemetry detail UI ([#402](https://github.com/mashiro/otelop/issues/402)) ([4cf9104](https://github.com/mashiro/otelop/commit/4cf9104f3076a2b28b5a68cc59cd478045847ea0))
* **traces:** support span links and reference navigation ([#401](https://github.com/mashiro/otelop/issues/401)) ([dabc2a7](https://github.com/mashiro/otelop/commit/dabc2a7625bb9e1afdc0662f4d15ebcd25694100))


### Bug Fixes

* **deps:** update all non-major dependencies ([#396](https://github.com/mashiro/otelop/issues/396)) ([ac4e7c7](https://github.com/mashiro/otelop/commit/ac4e7c7fc87189a2d9d738c1ad8c4f75ccac41fd))
* **deps:** update all non-major dependencies ([#399](https://github.com/mashiro/otelop/issues/399)) ([e011e53](https://github.com/mashiro/otelop/commit/e011e53f191222918219357e56314a9b0a50136e))
* **deps:** update all non-major dependencies ([#400](https://github.com/mashiro/otelop/issues/400)) ([79456ae](https://github.com/mashiro/otelop/commit/79456ae0e8df8e51b23c57026645accc1e14d975))
* **deps:** update dependency @tanstack/react-query to v5.104.2 ([#405](https://github.com/mashiro/otelop/issues/405)) ([9df6c01](https://github.com/mashiro/otelop/commit/9df6c0129324a92ab5a6682e6c3e66762efd34c3))
* **deps:** update dependency lucide-react to v1.53.0 ([#398](https://github.com/mashiro/otelop/issues/398)) ([37bb0d9](https://github.com/mashiro/otelop/commit/37bb0d95d878f0be63c4540a0fa16f8c2815dc3b))
* **frontend:** comply with waterfall tooltip styling rules ([#403](https://github.com/mashiro/otelop/issues/403)) ([f9a6edb](https://github.com/mashiro/otelop/commit/f9a6edb048651473a9978fad1fea49f5a41eebd2))
* **frontend:** unify detail sections with accordions ([#404](https://github.com/mashiro/otelop/issues/404)) ([a556466](https://github.com/mashiro/otelop/commit/a55646665e9802551f5c54638208330d8c151014))

## [2.3.0](https://github.com/mashiro/otelop/compare/v2.2.1...v2.3.0) (2026-10-09)


### Features

* **frontend:** add persistent metric filters ([#388](https://github.com/mashiro/otelop/issues/388)) ([644f1ec](https://github.com/mashiro/otelop/commit/644f1ec400e5b946cd9153e7ecd3e3c0368a2cb3))


### Bug Fixes

* **deps:** update all non-major dependencies ([#381](https://github.com/mashiro/otelop/issues/381)) ([efb67ab](https://github.com/mashiro/otelop/commit/efb67ab63b904be55658e7e61948ed80f9ceaba9))
* **deps:** update all non-major dependencies ([#391](https://github.com/mashiro/otelop/issues/391)) ([245ce42](https://github.com/mashiro/otelop/commit/245ce429905d2000d7f6796219414b608e8ebaf9))
* **deps:** update all non-major dependencies ([#392](https://github.com/mashiro/otelop/issues/392)) ([9ade3d4](https://github.com/mashiro/otelop/commit/9ade3d4307bb713c58542e33176918def180ae9c))
* **deps:** update dependency lucide-react to v1.51.0 ([#385](https://github.com/mashiro/otelop/issues/385)) ([66bb766](https://github.com/mashiro/otelop/commit/66bb7669f2aa7029b04a4b545143358ec4429b27))
* **deps:** update dependency lucide-react to v1.52.0 ([#387](https://github.com/mashiro/otelop/issues/387)) ([b2dd150](https://github.com/mashiro/otelop/commit/b2dd15046fee5de51889116dca92379c950f0586))
* **deps:** update opentelemetry-go ([#379](https://github.com/mashiro/otelop/issues/379)) ([516c6dc](https://github.com/mashiro/otelop/commit/516c6dcdbc954c366939827f2c8d286048410a61))

## [2.2.1](https://github.com/mashiro/otelop/compare/v2.2.0...v2.2.1) (2026-10-05)


### Bug Fixes

* **deps:** update all non-major dependencies ([#362](https://github.com/mashiro/otelop/issues/362)) ([3839a0c](https://github.com/mashiro/otelop/commit/3839a0c0c44cd34b0032023c090dabe2e8405c00))
* **deps:** update all non-major dependencies ([#365](https://github.com/mashiro/otelop/issues/365)) ([ba66072](https://github.com/mashiro/otelop/commit/ba66072cebabf65defd678c2d91b693d71ca8e15))
* **deps:** update all non-major dependencies ([#367](https://github.com/mashiro/otelop/issues/367)) ([0da37e0](https://github.com/mashiro/otelop/commit/0da37e0ccf5e7a6eac3b74889c124b92613246c9))
* **deps:** update all non-major dependencies ([#368](https://github.com/mashiro/otelop/issues/368)) ([afaf929](https://github.com/mashiro/otelop/commit/afaf92981c6a9f5ac0554ef2183e63977af0999e))
* **deps:** update all non-major dependencies ([#376](https://github.com/mashiro/otelop/issues/376)) ([ed90924](https://github.com/mashiro/otelop/commit/ed909244b48bb8b84e78b48a2b75a93e3be8b2bc))
* **deps:** update all non-major dependencies ([#378](https://github.com/mashiro/otelop/issues/378)) ([50daef1](https://github.com/mashiro/otelop/commit/50daef1a54a2b22e5d64e07fe17b0fc7dd2b70d3))
* **deps:** update dependency @tanstack/react-router to v1.170.39 ([#364](https://github.com/mashiro/otelop/issues/364)) ([4cfe275](https://github.com/mashiro/otelop/commit/4cfe275c538191f9272ce3e35603a5003b0b7474))
* **deps:** update dependency jotai to v3.0.1 ([#373](https://github.com/mashiro/otelop/issues/373)) ([c6c574e](https://github.com/mashiro/otelop/commit/c6c574e7607ad1b940ccf3be41cfdb205ecfad9d))
* **deps:** update dependency lucide-react to v1.49.0 ([#374](https://github.com/mashiro/otelop/issues/374)) ([34b433f](https://github.com/mashiro/otelop/commit/34b433fd4af0665291b800ef2b1d845e739b9407))
* **deps:** update dependency shadcn to v4.21.1 ([#377](https://github.com/mashiro/otelop/issues/377)) ([23e00fc](https://github.com/mashiro/otelop/commit/23e00fc7eac8f811e17547b3b4cb500945cba85b))
* **deps:** update module github.com/duckdb/duckdb-go/v2 to v2.10506.0 ([#375](https://github.com/mashiro/otelop/issues/375)) ([cbdb55a](https://github.com/mashiro/otelop/commit/cbdb55ae268b28aa505e105ffd8015e417188f3a))
* **deps:** update opentelemetry-collector ([#371](https://github.com/mashiro/otelop/issues/371)) ([b3c458c](https://github.com/mashiro/otelop/commit/b3c458c74cc58fcfd6bf39dce9efa2e5b970d11e))
* **store:** deduplicate metric series keys during sweep ([#382](https://github.com/mashiro/otelop/issues/382)) ([8aeeb6d](https://github.com/mashiro/otelop/commit/8aeeb6d2fe20c388cd83ee938a6eda6f657f97ca))

## [2.2.0](https://github.com/mashiro/otelop/compare/v2.1.0...v2.2.0) (2026-09-24)


### Features

* **cli:** align option names with config key paths ([#359](https://github.com/mashiro/otelop/issues/359)) ([72cc365](https://github.com/mashiro/otelop/commit/72cc3657a61eb706d1850fbb40a8061bd31cb873))


### Bug Fixes

* **deps:** update all non-major dependencies ([#353](https://github.com/mashiro/otelop/issues/353)) ([857b54c](https://github.com/mashiro/otelop/commit/857b54c70e5a428cdae9201373e0e8450a372529))

## [2.1.0](https://github.com/mashiro/otelop/compare/v2.0.0...v2.1.0) (2026-09-24)


### Features

* **frontend:** add server info dialog with storage and sweep status ([#349](https://github.com/mashiro/otelop/issues/349)) ([6ba365a](https://github.com/mashiro/otelop/commit/6ba365ae988c27b31ded57de5190a10239f4cbe8))


### Bug Fixes

* **cli:** resolve environment variables in info ([#347](https://github.com/mashiro/otelop/issues/347)) ([0298dbf](https://github.com/mashiro/otelop/commit/0298dbf304c6aef6eb319ecd23a7f331dd961c94))
* **deps:** update all non-major dependencies ([#339](https://github.com/mashiro/otelop/issues/339)) ([c39bd2f](https://github.com/mashiro/otelop/commit/c39bd2fd09d27c09e8cd71b920ea74b8751bf340))
* **deps:** update all non-major dependencies ([#348](https://github.com/mashiro/otelop/issues/348)) ([65b4105](https://github.com/mashiro/otelop/commit/65b4105dcda972274df3d9e398d5e6ff4d6c9160))
* **frontend:** keep stored theme applied after reload ([#355](https://github.com/mashiro/otelop/issues/355)) ([bcb1465](https://github.com/mashiro/otelop/commit/bcb14658206a143ffaeac5b89e3701cafee6fd98))
* **frontend:** match log severity text case-insensitively ([#346](https://github.com/mashiro/otelop/issues/346)) ([0a8d0d0](https://github.com/mashiro/otelop/commit/0a8d0d083281a09efcd91c35d91dc19581ec1741))
* **frontend:** restore readable typography with Nova styles ([#356](https://github.com/mashiro/otelop/issues/356)) ([3b3324e](https://github.com/mashiro/otelop/commit/3b3324e45d4a4489841b6e6d9921821e0bb56049))


### Performance Improvements

* **storage:** cap DuckDB memory with configurable memory_limit ([#352](https://github.com/mashiro/otelop/issues/352)) ([a179506](https://github.com/mashiro/otelop/commit/a179506d57f7df042c2450c021009c21029abb9e))

## [2.0.0](https://github.com/mashiro/otelop/compare/v1.2.3...v2.0.0) (2026-09-19)


### Features

* add health probes and automatic dev server reload ([#309](https://github.com/mashiro/otelop/issues/309)) ([d27b609](https://github.com/mashiro/otelop/commit/d27b60910c291523216e8bcaa5d1dbb21f5976a4))
* **frontend:** add keyboard shortcuts for details and search ([#312](https://github.com/mashiro/otelop/issues/312)) ([3583901](https://github.com/mashiro/otelop/commit/3583901a8d5f79df0d224edbb3b51583b8a6275b))
* **frontend:** add trace range selection and span navigation ([#316](https://github.com/mashiro/otelop/issues/316)) ([412b805](https://github.com/mashiro/otelop/commit/412b805891d7667ada946de2c5890f869c5bf0d3))
* **frontend:** adopt TanStack Router and Query ([#307](https://github.com/mashiro/otelop/issues/307)) ([cf826c8](https://github.com/mashiro/otelop/commit/cf826c8d9d7d76a4e79409759b5077b72072fa33))
* **frontend:** improve time window controls and add three-day range ([#334](https://github.com/mashiro/otelop/issues/334)) ([4ce023a](https://github.com/mashiro/otelop/commit/4ce023a32a71f1fc88235936f9b41f5654e58319))
* **frontend:** select metric series from chart legends ([#308](https://github.com/mashiro/otelop/issues/308)) ([fe80062](https://github.com/mashiro/otelop/commit/fe80062b4f63a6f65d0f18c9f4f76ec1668c7d41))
* **search:** add signal filters and database-backed suggestions ([#300](https://github.com/mashiro/otelop/issues/300)) ([e294d1e](https://github.com/mashiro/otelop/commit/e294d1e4a98cdc5876af836d658d746911e54829))


### Bug Fixes

* **deps:** update all non-major dependencies ([#310](https://github.com/mashiro/otelop/issues/310)) ([b417cda](https://github.com/mashiro/otelop/commit/b417cda028cac879f0f1e5164ae0a1ac3903c34a))
* **deps:** update all non-major dependencies ([#314](https://github.com/mashiro/otelop/issues/314)) ([c61d045](https://github.com/mashiro/otelop/commit/c61d045bd2d51869457d029592ab1fdb40eeb627))
* **deps:** update dependency lucide-react to v1.45.0 ([#301](https://github.com/mashiro/otelop/issues/301)) ([6eb4d00](https://github.com/mashiro/otelop/commit/6eb4d005edb3a0daa53a9206f9446e03470d33e5))
* **deps:** update dependency tailwind-merge to v3.7.0 ([#313](https://github.com/mashiro/otelop/issues/313)) ([279d518](https://github.com/mashiro/otelop/commit/279d5180caffea92813a8481e4396aad929a1c6d))
* **deps:** update opentelemetry-collector ([#317](https://github.com/mashiro/otelop/issues/317)) ([ebaec78](https://github.com/mashiro/otelop/commit/ebaec78f85b14f789b237a37070ad33b6b46735a))
* **frontend:** anchor live metric charts to current time ([#335](https://github.com/mashiro/otelop/issues/335)) ([867e6a2](https://github.com/mashiro/otelop/commit/867e6a290e30204273d79509bd8536d347f6804a))
* **frontend:** consolidate signal filtering controls ([#321](https://github.com/mashiro/otelop/issues/321)) ([54c9004](https://github.com/mashiro/otelop/commit/54c9004e2bf1978d122b0ab32d6804980062004d))
* **frontend:** make surrounding logs action less prominent ([#303](https://github.com/mashiro/otelop/issues/303)) ([786f5bd](https://github.com/mashiro/otelop/commit/786f5bd19e34ac262c3338e78641cc4252d0affb))
* **frontend:** persist span selection and align responsive details ([#323](https://github.com/mashiro/otelop/issues/323)) ([8b53f51](https://github.com/mashiro/otelop/commit/8b53f5117a5451a53ac0a886b4893a400be392a6))
* **frontend:** replace action title attributes with tooltips ([#305](https://github.com/mashiro/otelop/issues/305)) ([6fbcaad](https://github.com/mashiro/otelop/commit/6fbcaad81e148bff5bba49fd69f807b67d2f02eb))
* **frontend:** simplify load more button design ([#311](https://github.com/mashiro/otelop/issues/311)) ([2a86dde](https://github.com/mashiro/otelop/commit/2a86dde483c3fafecf46315e4432ce3a451d9413))
* **frontend:** unify detail sidebars and consolidate trace/log/metric view logic ([#326](https://github.com/mashiro/otelop/issues/326)) ([eb1163f](https://github.com/mashiro/otelop/commit/eb1163ff050a16f9624ad386ae0c20ec278e0f14))
* **frontend:** unify trace collapse styling and remove row borders ([#324](https://github.com/mashiro/otelop/issues/324)) ([e3d8dc2](https://github.com/mashiro/otelop/commit/e3d8dc24f9c85e7bdb74e4a5a97bdbad0d8790ae))


### Documentation

* **readme:** refresh README and screenshots for 2.0.0 ([#338](https://github.com/mashiro/otelop/issues/338)) ([7ecbc58](https://github.com/mashiro/otelop/commit/7ecbc58ea0f9f7db44dbeb435002d2c77fbd2e7b))

## [1.2.3](https://github.com/mashiro/otelop/compare/v1.2.2...v1.2.3) (2026-09-13)


### Bug Fixes

* **deps:** preserve monorepo grouping precedence ([#242](https://github.com/mashiro/otelop/issues/242)) ([3b97a6e](https://github.com/mashiro/otelop/commit/3b97a6e7dd8dfa66f3360457f7714cb2b00a48fd))
* **deps:** restore non-major grouping precedence ([#246](https://github.com/mashiro/otelop/issues/246)) ([bed6602](https://github.com/mashiro/otelop/commit/bed6602611ca94f10a1a1d9822c8e6b443cd9b4e))
* **deps:** split OpenTelemetry update groups ([#239](https://github.com/mashiro/otelop/issues/239)) ([28f2975](https://github.com/mashiro/otelop/commit/28f29755a66fe20f4004974dff6124f3ca5a77cb))
* **deps:** update all non-major dependencies ([#230](https://github.com/mashiro/otelop/issues/230)) ([c157f88](https://github.com/mashiro/otelop/commit/c157f882c6b9fc1ae076e32272e0d833e1680629))
* **deps:** update all non-major dependencies ([#235](https://github.com/mashiro/otelop/issues/235)) ([a2d08aa](https://github.com/mashiro/otelop/commit/a2d08aa64b182de9e593338e39c698f46148220c))
* **deps:** update all non-major dependencies ([#240](https://github.com/mashiro/otelop/issues/240)) ([fb0c3d7](https://github.com/mashiro/otelop/commit/fb0c3d74fbff5635e4fcb8d644f74083c16bd81e))
* **deps:** update all non-major dependencies ([#251](https://github.com/mashiro/otelop/issues/251)) ([d880772](https://github.com/mashiro/otelop/commit/d88077276c9b37a14dbe681bc2a032d04b94f99b))
* **deps:** update all non-major dependencies ([#256](https://github.com/mashiro/otelop/issues/256)) ([df58237](https://github.com/mashiro/otelop/commit/df582370b8f84c1e17542a282773c05ce6d8da1a))
* **deps:** update all non-major dependencies ([#263](https://github.com/mashiro/otelop/issues/263)) ([97a0e89](https://github.com/mashiro/otelop/commit/97a0e89a8e382bb61fcdd9214b0cdd55a120d964))
* **deps:** update all non-major dependencies ([#266](https://github.com/mashiro/otelop/issues/266)) ([5594472](https://github.com/mashiro/otelop/commit/55944726da8347f1e840a9c0e7ebdd0f72d0ef65))
* **deps:** update all non-major dependencies ([#267](https://github.com/mashiro/otelop/issues/267)) ([b646694](https://github.com/mashiro/otelop/commit/b6466948a58925acb6116f25c5d77b41e608eeab))
* **deps:** update all non-major dependencies ([#278](https://github.com/mashiro/otelop/issues/278)) ([47de12c](https://github.com/mashiro/otelop/commit/47de12c47b86fa37801e4a4a84e00ebc5dfee015))
* **deps:** update all non-major dependencies ([#279](https://github.com/mashiro/otelop/issues/279)) ([c970301](https://github.com/mashiro/otelop/commit/c970301d185b73a2ef9410cb6e59ba5b02f7f13a))
* **deps:** update all non-major dependencies ([#280](https://github.com/mashiro/otelop/issues/280)) ([df7f577](https://github.com/mashiro/otelop/commit/df7f577770a670394857789e0c1da54711b34ec6))
* **deps:** update all non-major dependencies ([#283](https://github.com/mashiro/otelop/issues/283)) ([4e2c6de](https://github.com/mashiro/otelop/commit/4e2c6dea6232142a1515d1a0e4f6d33c576b74fd))
* **deps:** update all non-major dependencies ([#286](https://github.com/mashiro/otelop/issues/286)) ([d1df668](https://github.com/mashiro/otelop/commit/d1df6685b559a81af382ec08d03e97d286c5e8fb))
* **deps:** update all non-major dependencies ([#288](https://github.com/mashiro/otelop/issues/288)) ([8e2d26c](https://github.com/mashiro/otelop/commit/8e2d26c78e391be738e1441047ba54a344c12a09))
* **deps:** update all non-major dependencies ([#290](https://github.com/mashiro/otelop/issues/290)) ([8a184da](https://github.com/mashiro/otelop/commit/8a184da2ddc75f4cb47e5850afca6bb04310438a))
* **deps:** update all non-major dependencies ([#294](https://github.com/mashiro/otelop/issues/294)) ([6b23e77](https://github.com/mashiro/otelop/commit/6b23e7703819d63ed1baa1adaf5cd3943a1a96ac))
* **deps:** update dependency lucide-react to v1.30.0 ([#248](https://github.com/mashiro/otelop/issues/248)) ([c961218](https://github.com/mashiro/otelop/commit/c961218fe9ded4040b812bb833eb3a2916bfbb21))
* **deps:** update dependency lucide-react to v1.32.0 ([#261](https://github.com/mashiro/otelop/issues/261)) ([4eae8b6](https://github.com/mashiro/otelop/commit/4eae8b6ad477ec92c855befd015fb36662d8258b))
* **deps:** update dependency lucide-react to v1.43.0 ([#292](https://github.com/mashiro/otelop/issues/292)) ([b2c3b2b](https://github.com/mashiro/otelop/commit/b2c3b2b4f46c805931b7f1f5a3be061752b8f93a))
* **deps:** update dependency lucide-react to v1.44.0 ([#295](https://github.com/mashiro/otelop/issues/295)) ([e7fe7bb](https://github.com/mashiro/otelop/commit/e7fe7bb0c8267c0d358c891529369f66ff56108a))
* **deps:** update dependency shadcn to v4.17.0 ([#252](https://github.com/mashiro/otelop/issues/252)) ([42f25b9](https://github.com/mashiro/otelop/commit/42f25b90c1196c6168d8e1506887ec3f14256f3f))
* **deps:** update dependency temporal-polyfill to v1.0.3 ([#234](https://github.com/mashiro/otelop/issues/234)) ([a115f9b](https://github.com/mashiro/otelop/commit/a115f9bbbe504b9d652cce6c679cf9c576e5d0a3))
* **deps:** update module github.com/urfave/cli/v3 to v3.11.0 ([#259](https://github.com/mashiro/otelop/issues/259)) ([26f565e](https://github.com/mashiro/otelop/commit/26f565e1ccb44c9ca6033bc28f5c35339c636f00))
* **deps:** update OpenTelemetry compatibility set ([#245](https://github.com/mashiro/otelop/issues/245)) ([6aed43f](https://github.com/mashiro/otelop/commit/6aed43f3fc4e2dd46bb611f9b8bc5554fb67994d))
* **deps:** update opentelemetry-collector ([#241](https://github.com/mashiro/otelop/issues/241)) ([8bcae20](https://github.com/mashiro/otelop/commit/8bcae20092be4e5576f5703c2cff1fd030f97951))
* **deps:** update opentelemetry-collector ([#260](https://github.com/mashiro/otelop/issues/260)) ([f40f2c0](https://github.com/mashiro/otelop/commit/f40f2c09e44fb7faf97b72bfed130f5198ba7c3a))
* **deps:** update opentelemetry-collector to v0.160.0 ([#284](https://github.com/mashiro/otelop/issues/284)) ([f62a7df](https://github.com/mashiro/otelop/commit/f62a7df97dfe8b9bd9096717f5ceb906f05c316f))
* **deps:** update opentelemetry-collector to v1.66.0 ([#282](https://github.com/mashiro/otelop/issues/282)) ([e323cc3](https://github.com/mashiro/otelop/commit/e323cc30e2a33686cb72fa44b5c79af7ef58b5cd))
* **deps:** update opentelemetry-go ([#236](https://github.com/mashiro/otelop/issues/236)) ([ce61f19](https://github.com/mashiro/otelop/commit/ce61f19f897859beb9bae49b6adf3a93bf4aed59))
* **deps:** update opentelemetry-go ([#274](https://github.com/mashiro/otelop/issues/274)) ([14ad93e](https://github.com/mashiro/otelop/commit/14ad93e60745b4d6451a01e41e7746227bcf0306))
* **deps:** update opentelemetry-go ([#275](https://github.com/mashiro/otelop/issues/275)) ([823873f](https://github.com/mashiro/otelop/commit/823873f990da71cf2e3bf9d091338199804b3759))

## [1.2.2](https://github.com/mashiro/otelop/compare/v1.2.1...v1.2.2) (2026-08-03)


### Bug Fixes

* **frontend:** stabilize metric chart aggregation ([#228](https://github.com/mashiro/otelop/issues/228)) ([b03e38d](https://github.com/mashiro/otelop/commit/b03e38db835af9956aaae1647b9305b1750b73f5))

## [1.2.1](https://github.com/mashiro/otelop/compare/v1.2.0...v1.2.1) (2026-08-02)


### Bug Fixes

* **cli:** remove unsolicited docs promotion ([#223](https://github.com/mashiro/otelop/issues/223)) ([51e8608](https://github.com/mashiro/otelop/commit/51e86086205c15edbf55e3f042557fc5c1b2cc57))

## [1.2.0](https://github.com/mashiro/otelop/compare/v1.1.0...v1.2.0) (2026-08-02)


### Features

* **cli:** add embedded agent-friendly docs ([#217](https://github.com/mashiro/otelop/issues/217)) ([52f4650](https://github.com/mashiro/otelop/commit/52f4650c8b2afb24dc361dd946b49d92df012dc1))
* **frontend:** select chart time range by dragging ([#221](https://github.com/mashiro/otelop/issues/221)) ([57a50de](https://github.com/mashiro/otelop/commit/57a50de7205924fbd1b130815ea52fbebbe5ab73))


### Bug Fixes

* **deps:** update all non-major dependencies ([#201](https://github.com/mashiro/otelop/issues/201)) ([48b6873](https://github.com/mashiro/otelop/commit/48b68733863ab0bc63ae18b06efefe1d3ab94ddc))
* **deps:** update all non-major dependencies ([#203](https://github.com/mashiro/otelop/issues/203)) ([30ac325](https://github.com/mashiro/otelop/commit/30ac325747c0e87a40ad69bf7862a1f9dd0a28ba))
* **deps:** update all non-major dependencies ([#208](https://github.com/mashiro/otelop/issues/208)) ([3c263ac](https://github.com/mashiro/otelop/commit/3c263acff13309416f0f3d1755d613a61078f0c4))
* **deps:** update all non-major dependencies ([#210](https://github.com/mashiro/otelop/issues/210)) ([8c98dfa](https://github.com/mashiro/otelop/commit/8c98dfafd833d8140962993facfc5c3e26bf8f2e))
* **deps:** update all non-major dependencies ([#218](https://github.com/mashiro/otelop/issues/218)) ([82ae17a](https://github.com/mashiro/otelop/commit/82ae17a3589954d7a7b7261c20fcd09bb7d95309))
* **deps:** update all non-major dependencies to v19.2.8 ([#198](https://github.com/mashiro/otelop/issues/198)) ([281415b](https://github.com/mashiro/otelop/commit/281415b3568d3a01565d61a09b906418d35ed657))
* **deps:** update all non-major dependencies to v5.3.0 ([#194](https://github.com/mashiro/otelop/issues/194)) ([566f5ad](https://github.com/mashiro/otelop/commit/566f5ad2320a51b152a1004ada16a880c9ac06d8))
* **deps:** update opentelemetry-go ([#199](https://github.com/mashiro/otelop/issues/199)) ([29a2ed3](https://github.com/mashiro/otelop/commit/29a2ed3bddc71ba1d199dfb99fb7e9bb743daaf3))
* **frontend:** stabilize metric series colors ([#219](https://github.com/mashiro/otelop/issues/219)) ([c4aeb90](https://github.com/mashiro/otelop/commit/c4aeb90e44f94ed80381dded177e9479934d8eab))
* **metrics:** correct query window semantics ([#216](https://github.com/mashiro/otelop/issues/216)) ([c9630ba](https://github.com/mashiro/otelop/commit/c9630babd6c1605c7c86f1fdf0e8a459e58fda0c))
* **metrics:** preserve chart meaning across time windows ([#215](https://github.com/mashiro/otelop/issues/215)) ([404f697](https://github.com/mashiro/otelop/commit/404f697bb9b1884d5bf50e8d47317acb15360b1e))

## [1.1.0](https://github.com/mashiro/otelop/compare/v1.0.0...v1.1.0) (2026-07-21)


### Features

* **frontend:** add 3h and 12h time range options ([#177](https://github.com/mashiro/otelop/issues/177)) ([07993fd](https://github.com/mashiro/otelop/commit/07993fd808d75b030e9d8e63d3da1ae39dda9fe6))
* **frontend:** bounded sliding render window with configurable size ([#189](https://github.com/mashiro/otelop/issues/189)) ([66b6556](https://github.com/mashiro/otelop/commit/66b6556c9e282a1be1d15404fbd0efd501666501))
* **server:** remove MCP server endpoint ([#179](https://github.com/mashiro/otelop/issues/179)) ([c6fa723](https://github.com/mashiro/otelop/commit/c6fa723bb508c2375c4cb89a66f5a0258a6c3c01))


### Bug Fixes

* **cli:** shut down daemon when collector fails after startup ([#182](https://github.com/mashiro/otelop/issues/182)) ([9733f7c](https://github.com/mashiro/otelop/commit/9733f7c557f4ae3982abf3dd84b82341b0264bd2))
* **config:** bind Web UI/API to loopback by default ([#181](https://github.com/mashiro/otelop/issues/181)) ([f2c65c9](https://github.com/mashiro/otelop/commit/f2c65c9e4c3fdc63a3180c92d1961b22e9e29b9c))
* **deps:** update all non-major dependencies ([#190](https://github.com/mashiro/otelop/issues/190)) ([a30f21f](https://github.com/mashiro/otelop/commit/a30f21f2a6dd1c749d5dbbb970d26728d3b3d85b))
* **deps:** update dependency jotai to v2.20.2 ([#173](https://github.com/mashiro/otelop/issues/173)) ([4e61f8e](https://github.com/mashiro/otelop/commit/4e61f8eabdecadaac06bf9f85658a7d76fb1874f))
* **frontend:** show time range labels instead of raw values in select trigger ([#178](https://github.com/mashiro/otelop/issues/178)) ([014a2df](https://github.com/mashiro/otelop/commit/014a2df1271155cbc56942f76c9d0f7c55b1b38b))
* **graphql:** bound query depth, length, and page limits ([#183](https://github.com/mashiro/otelop/issues/183)) ([801627c](https://github.com/mashiro/otelop/commit/801627c512ed955606353e3d03352b911b3287fe))
* **server:** restrict WS origins, add CSRF and Host validation ([#180](https://github.com/mashiro/otelop/issues/180)) ([8ee6dde](https://github.com/mashiro/otelop/commit/8ee6dde8666a99dae16c56fb65952caad36ee556))


### Performance Improvements

* **frontend:** batch WebSocket deliveries into throttled store updates ([#192](https://github.com/mashiro/otelop/issues/192)) ([ddfb57d](https://github.com/mashiro/otelop/commit/ddfb57d968cdeccc89edd2bbf5ddc9ae3f676bd7))
* **frontend:** parse timestamps once at the ingest boundary ([#191](https://github.com/mashiro/otelop/issues/191)) ([47be9a9](https://github.com/mashiro/otelop/commit/47be9a9927f5f8386cac5b8057f0cf9bb1787cb8))

## [1.0.0](https://github.com/mashiro/otelop/compare/v0.7.0...v1.0.0) (2026-07-15)


### ⚠ BREAKING CHANGES

* **storage:** replace in-memory ring buffers with embedded DuckDB persistence ([#165](https://github.com/mashiro/otelop/issues/165))
* **storage:** Remove the per-signal capacity settings and replace them with DuckDB-backed storage retention and size limits.
* **storage:** the config keys trace_cap, metric_cap, log_cap, and max_data_points (and their CLI flags/env vars) are removed. Use the new [storage] section: path, retention (default "7d"), max_size (default "4GB"), or --storage-path/--retention/--max-size.

### Features

* add server-backed telemetry exploration ([66bcb11](https://github.com/mashiro/otelop/commit/66bcb11fc29b9e13147c1d48a1fbc06b81c085f0))
* **cli:** add otelop info and focus status on process state ([ee10e35](https://github.com/mashiro/otelop/commit/ee10e35717a33f1c7ce22fb7ead900bff3bd6446))
* **frontend:** add time-range selector to metric detail chart ([#157](https://github.com/mashiro/otelop/issues/157)) ([90fc074](https://github.com/mashiro/otelop/commit/90fc074587d216f05983eea7cebb5b8fed2e1405))
* **frontend:** default metric range to 1h, add 6h/24h options, persist range in URL ([f564650](https://github.com/mashiro/otelop/commit/f564650f2d71018bd261035ef0df321cc0e00fe7))
* **frontend:** navigate metric time windows ([f804401](https://github.com/mashiro/otelop/commit/f8044016666f29d4af1ee0cebd285ac6eb760b37))
* **frontend:** remove header clear-all button ([b76dfba](https://github.com/mashiro/otelop/commit/b76dfbaac10eb18354be20d75119b2a33dbab8fc))
* **frontend:** scope trace/log lists by time range with server-side pagination ([4e4e10a](https://github.com/mashiro/otelop/commit/4e4e10a699b0912e4ce95435694dd361d4d9d227)), closes [#160](https://github.com/mashiro/otelop/issues/160)
* **frontend:** server-backed time ranges, facet aggregation, and range-scoped totals ([1580340](https://github.com/mashiro/otelop/commit/1580340ffc6ef1d48c814e0a3316ae27af846f11))
* **frontend:** show log and data point details in sidebars, sync log selection to URL ([#155](https://github.com/mashiro/otelop/issues/155)) ([00591a1](https://github.com/mashiro/otelop/commit/00591a1ffffe24f698b2362d37a782448f640c4a))
* **frontend:** sync active tab and detail selection to URL ([#151](https://github.com/mashiro/otelop/issues/151)) ([f1d61ba](https://github.com/mashiro/otelop/commit/f1d61bae193aad43ba4bb607001548a938ca9a41))
* **frontend:** unify time range controls ([da929c8](https://github.com/mashiro/otelop/commit/da929c893cb2fbf5431cefc779d2621fe22e8c8d))
* **graphql:** use cursor-based signal pagination ([798d2c1](https://github.com/mashiro/otelop/commit/798d2c1cbe876d4dfe0b7270c23eaa2090385d37))
* **metrics:** group histogram distribution statistics ([676bb15](https://github.com/mashiro/otelop/commit/676bb15f4a67d89b10b039ee60cbd9f2a51eb5a7))
* **metrics:** preserve raw distributions and expose percentiles ([98f466c](https://github.com/mashiro/otelop/commit/98f466c5b5bdb769e5ffd0ff5f58c93565fda8a3))
* **search:** search across retained telemetry ([48966d0](https://github.com/mashiro/otelop/commit/48966d0209fd711e4bb5b56bb48d0b15b0fa38ed))
* **search:** server-side search for trace/log lists ([3bc545a](https://github.com/mashiro/otelop/commit/3bc545a094fb0b0aa1a68a52e87b5125b616fd95)), closes [#161](https://github.com/mashiro/otelop/issues/161)
* **storage:** add DuckDB telemetry ([529adc9](https://github.com/mashiro/otelop/commit/529adc903911d75dd658796780062a66164698d7))
* **storage:** add write pipeline telemetry ([d730bfd](https://github.com/mashiro/otelop/commit/d730bfddd5e838052f7bcb073fea59556e011df4))
* **storage:** replace in-memory buffers with DuckDB ([64c88d9](https://github.com/mashiro/otelop/commit/64c88d9014543a5856de1b73d4a162b282f1aad9))
* **storage:** replace in-memory ring buffers with DuckDB persistence ([9661374](https://github.com/mashiro/otelop/commit/9661374ef9532d6d8e8286b2d7b369c0ca364e2d))
* **storage:** replace in-memory ring buffers with embedded DuckDB persistence ([#165](https://github.com/mashiro/otelop/issues/165)) ([20aadf2](https://github.com/mashiro/otelop/commit/20aadf2c9e2ac765f8f732411123fd2e913a331d))


### Bug Fixes

* **broadcast:** encode empty span events as arrays ([a2dec0b](https://github.com/mashiro/otelop/commit/a2dec0b5ee484673e2caf3f05049cbfb57690b97))
* **build:** update renamed mise task references ([7a6be7e](https://github.com/mashiro/otelop/commit/7a6be7e37f79f37a2310407e86f9d5509624b52c))
* **cli:** avoid stop timeout in debug mode ([e765efa](https://github.com/mashiro/otelop/commit/e765efad92e90f176d946b8ac93c0309f3e17cf8))
* **cli:** stop reporting a spurious timeout when the process exits near the deadline ([5428d6c](https://github.com/mashiro/otelop/commit/5428d6ce775d78fc8541c0b9da463f6c9239f88d)), closes [#163](https://github.com/mashiro/otelop/issues/163)
* **deps:** update all non-major dependencies ([#150](https://github.com/mashiro/otelop/issues/150)) ([7ff6224](https://github.com/mashiro/otelop/commit/7ff62244aed1caea5a53cf5af741abf6354369d9))
* **deps:** update dependency lucide-react to v1.24.0 ([#167](https://github.com/mashiro/otelop/issues/167)) ([b5500a0](https://github.com/mashiro/otelop/commit/b5500a063fd31dfdfa50e147c20ba0c2bd8a26a1))
* **frontend:** align retained-history pagination ([2c73078](https://github.com/mashiro/otelop/commit/2c730781d065f05746b7133a765feeb049c56313))
* **frontend:** distinguish live window from connection ([da2294b](https://github.com/mashiro/otelop/commit/da2294b836cb0be8f5e68c04512907a72aef9118))
* **frontend:** keep metrics search recoverable and search state consistent ([492e6f2](https://github.com/mashiro/otelop/commit/492e6f2fa587a828abb2e9755da876c590d508ff))
* **frontend:** label monotonic sums as increase ([b525624](https://github.com/mashiro/otelop/commit/b5256242d565df56e5b0f2dc5762c565e34023e0))
* **frontend:** make search submission IME-safe ([0d9ccd8](https://github.com/mashiro/otelop/commit/0d9ccd80e64bc1ac05c4b3c9e13cdaa387c93013))
* **frontend:** pin pagination sessions and keep live rows through page fetches ([cf39a3c](https://github.com/mashiro/otelop/commit/cf39a3cd1150294d473eb233cb1ae1d74e2c8874))
* **frontend:** preserve complete metric search results ([7651067](https://github.com/mashiro/otelop/commit/765106751fb17f39275a9a9ffeaeceeba824ac3a))
* **frontend:** resolve traces outside the current log window ([b9aff70](https://github.com/mashiro/otelop/commit/b9aff70d9f94e8290557ac0c1b96b1a6ed6f53d0))
* **frontend:** show latest gauge and distribution values ([a6d3ad0](https://github.com/mashiro/otelop/commit/a6d3ad09a7db360de033092b33efb6be5df48a17))
* **logs:** continue pagination beyond time window ([ff4aec5](https://github.com/mashiro/otelop/commit/ff4aec5056db4c0e8ffd57e298ebe6ed53e4ff0e))
* **logs:** fall back to observed timestamp ([8d9e8fe](https://github.com/mashiro/otelop/commit/8d9e8fee2181da459d6eb6a32b93b9a57bb305de))
* **metrics:** improve duration histogram precision ([eb29f9c](https://github.com/mashiro/otelop/commit/eb29f9cef6aa3617cb56cef164a93471701520a3))
* **metrics:** label p50 as median ([87a1c67](https://github.com/mashiro/otelop/commit/87a1c67e98e4825d21cbd87c09ee9cd9ef29b5a9))
* **metrics:** retain distribution during range changes ([8765f42](https://github.com/mashiro/otelop/commit/8765f42a8980035808b6b4e20e45abfc65ee55fe))
* **storage:** identify dropped oversized traces ([9835bb9](https://github.com/mashiro/otelop/commit/9835bb9a38e98176a0871736b866a941029de727))
* **storage:** scope metric series identity to resource and instrumentation scope ([8756257](https://github.com/mashiro/otelop/commit/8756257eb8fc5d77e3bfeaf1c1fd71d8baa54b19))
* **traces:** align time windows with trace start ([784fe91](https://github.com/mashiro/otelop/commit/784fe9113bf8498b49df7dc644148bbe7605effb))


### Performance Improvements

* **broadcast:** batch live update queries ([a1c97bd](https://github.com/mashiro/otelop/commit/a1c97bd12e624e2aeede3724db7f61d567e92a6b))
* **frontend:** fetch metric summaries and header totals on initial load ([09de110](https://github.com/mashiro/otelop/commit/09de11054119d8cf82a79a0bd86f7510eedfd3d1)), closes [#162](https://github.com/mashiro/otelop/issues/162)
* **graphql:** optimize telemetry list queries ([c40bb7c](https://github.com/mashiro/otelop/commit/c40bb7cbb35b8cd6bb6df6aeb11906a9514c476f))
* **graphql:** stop N+1 trace-detail fetches and cap self-telemetry field spans ([cc49793](https://github.com/mashiro/otelop/commit/cc49793ac448b15ab5eeac52aa5185cd1d18de86))
* **metrics:** coalesce broadcast readbacks ([c4032b4](https://github.com/mashiro/otelop/commit/c4032b4e6c433ca1663823f020f9948d0849359d))
* **storage:** optimize trace processing ([74eced2](https://github.com/mashiro/otelop/commit/74eced20dfa706a3c00920499b2ddb582857d8ef))

## [0.7.0](https://github.com/mashiro/otelop/compare/v0.6.2...v0.7.0) (2026-07-06)


### Features

* **metrics:** expand data point rows to reveal full attributes and resource ([#149](https://github.com/mashiro/otelop/issues/149)) ([c7c8de6](https://github.com/mashiro/otelop/commit/c7c8de67b6cf49f05fbfb104f369f1b0e74c6446))
* **metrics:** expose raw cumulative alongside delta on DataPoint ([#142](https://github.com/mashiro/otelop/issues/142)) ([6900312](https://github.com/mashiro/otelop/commit/6900312a78f9deceecfc634ab2820d8c8b434b71))
* **metrics:** show session-total stat tiles for delta and cumulative Counters ([#148](https://github.com/mashiro/otelop/issues/148)) ([dc55353](https://github.com/mashiro/otelop/commit/dc5535394f652a8c0f43891b9c7d123008a11247))


### Bug Fixes

* **deps:** update all non-major dependencies ([41b5dc4](https://github.com/mashiro/otelop/commit/41b5dc4200934516b3c708c58d939686513f4a0b))
* **deps:** update all non-major dependencies ([7feecc5](https://github.com/mashiro/otelop/commit/7feecc5a3993dd14eda311e2c8695d38f8f6e8c9))
* **deps:** update all non-major dependencies ([3a50443](https://github.com/mashiro/otelop/commit/3a50443ae180eac9b261277ce1660e1c6f5d8b8b))
* **deps:** update all non-major dependencies ([#135](https://github.com/mashiro/otelop/issues/135)) ([d4c0382](https://github.com/mashiro/otelop/commit/d4c038288cb97a7775994e478564ae899ea76494))
* **deps:** update all non-major dependencies ([#140](https://github.com/mashiro/otelop/issues/140)) ([5971c65](https://github.com/mashiro/otelop/commit/5971c654c86c7a6638bfa32aefbeafd25f727052))
* **deps:** update all non-major dependencies ([#143](https://github.com/mashiro/otelop/issues/143)) ([1974f84](https://github.com/mashiro/otelop/commit/1974f84aa1382e4938815ea4ddb987e3bfa4ec6f))
* **deps:** update all non-major dependencies to v1.21.0 ([1e3c570](https://github.com/mashiro/otelop/commit/1e3c570e74ebc83a4ee73391e646308bce41d2ed))
* **deps:** update all non-major dependencies to v1.21.0 ([#122](https://github.com/mashiro/otelop/issues/122)) ([b239d44](https://github.com/mashiro/otelop/commit/b239d441ba908f8b65032ff3a8c20af3fafd4094))
* **deps:** update dependency lucide-react to v1.23.0 ([ed3a1fb](https://github.com/mashiro/otelop/commit/ed3a1fb4c140f6457686f5b0c48929dad7762aa0))
* **deps:** update dependency lucide-react to v1.23.0 ([#146](https://github.com/mashiro/otelop/issues/146)) ([b2a3143](https://github.com/mashiro/otelop/commit/b2a3143ab0e3f062f3cae7ee2786e68a01266b21))
* **deps:** update dependency shadcn to v4.12.0 ([407762e](https://github.com/mashiro/otelop/commit/407762ec9a72b7c632aa8c953960b8e20d7033a1))
* **deps:** update dependency shadcn to v4.12.0 ([#141](https://github.com/mashiro/otelop/issues/141)) ([1134f56](https://github.com/mashiro/otelop/commit/1134f56d8a954d00ebde123d6674c455e825d243))
* **deps:** update dependency temporal-polyfill to v1 ([#138](https://github.com/mashiro/otelop/issues/138)) ([4678ac6](https://github.com/mashiro/otelop/commit/4678ac6c5b188cf60ffe37b33bda0f17fc1994a9))

## [0.6.2](https://github.com/mashiro/otelop/compare/v0.6.1...v0.6.2) (2026-06-21)


### Bug Fixes

* **ci:** grant packages:write to release-please workflow ([#68](https://github.com/mashiro/otelop/issues/68)) ([346d59d](https://github.com/mashiro/otelop/commit/346d59d96eda49412f521a91769636cfbdeae9f7))
* **deps:** update all non-major dependencies ([#100](https://github.com/mashiro/otelop/issues/100)) ([25931f5](https://github.com/mashiro/otelop/commit/25931f5b6e25c05b5ae486c9e3c75712ded22efc))
* **deps:** update all non-major dependencies ([#101](https://github.com/mashiro/otelop/issues/101)) ([7b9fe0d](https://github.com/mashiro/otelop/commit/7b9fe0d6d9e64904e013549226688c9214fb34cc))
* **deps:** update all non-major dependencies ([#103](https://github.com/mashiro/otelop/issues/103)) ([8b5ea2d](https://github.com/mashiro/otelop/commit/8b5ea2dde52ff785cb7cde9d6d1fc76604fdb8d8))
* **deps:** update all non-major dependencies ([#105](https://github.com/mashiro/otelop/issues/105)) ([feb4567](https://github.com/mashiro/otelop/commit/feb4567cb28b54fbfd2e8592d2220d8b6301b4a1))
* **deps:** update all non-major dependencies ([#106](https://github.com/mashiro/otelop/issues/106)) ([35e41e7](https://github.com/mashiro/otelop/commit/35e41e7b987e75d4fbed60d6afe8f6fce1b14ccc))
* **deps:** update all non-major dependencies ([#112](https://github.com/mashiro/otelop/issues/112)) ([08f0b40](https://github.com/mashiro/otelop/commit/08f0b404c920530356cd5d28bfd5266c419e096c))
* **deps:** update all non-major dependencies ([#117](https://github.com/mashiro/otelop/issues/117)) ([8b76ca9](https://github.com/mashiro/otelop/commit/8b76ca9bb756a4ffb05ee4eb781bc71269c43a38))
* **deps:** update all non-major dependencies ([#71](https://github.com/mashiro/otelop/issues/71)) ([19d7cf2](https://github.com/mashiro/otelop/commit/19d7cf23c96cbbd214e1a180ee5c78f7afc2cd27))
* **deps:** update all non-major dependencies ([#72](https://github.com/mashiro/otelop/issues/72)) ([6454744](https://github.com/mashiro/otelop/commit/64547445942cbaef0a1c40e4dd18b086a76be7a4))
* **deps:** update all non-major dependencies ([#79](https://github.com/mashiro/otelop/issues/79)) ([5a1420e](https://github.com/mashiro/otelop/commit/5a1420e1154627be25b67d532710da708a3900a1))
* **deps:** update all non-major dependencies ([#84](https://github.com/mashiro/otelop/issues/84)) ([5dd579c](https://github.com/mashiro/otelop/commit/5dd579cffba507fed2455865c245fa69c28b6117))
* **deps:** update all non-major dependencies ([#85](https://github.com/mashiro/otelop/issues/85)) ([0cc3201](https://github.com/mashiro/otelop/commit/0cc32017dd441185e4736175d680132ee117052f))
* **deps:** update all non-major dependencies ([#87](https://github.com/mashiro/otelop/issues/87)) ([8900160](https://github.com/mashiro/otelop/commit/8900160ddf1030d1d8ea510a6eebeceec1f27c8e))
* **deps:** update all non-major dependencies ([#94](https://github.com/mashiro/otelop/issues/94)) ([2cef4a2](https://github.com/mashiro/otelop/commit/2cef4a2e45bf8d97fd4af4dce0ae0ad1365bb70e))
* **deps:** update all non-major dependencies ([#96](https://github.com/mashiro/otelop/issues/96)) ([222c0dd](https://github.com/mashiro/otelop/commit/222c0dda546440da7b56b9356d6ed6ab30186681))
* **deps:** update all non-major dependencies ([#98](https://github.com/mashiro/otelop/issues/98)) ([1ffff8d](https://github.com/mashiro/otelop/commit/1ffff8d68b5d0ee1ddf4dc983a037fe67ecba7b0))
* **deps:** update all non-major dependencies to v1.20.0 ([#121](https://github.com/mashiro/otelop/issues/121)) ([e49b648](https://github.com/mashiro/otelop/commit/e49b64888f57333bc8fac9409235635b4c406c15))
* **deps:** update all non-major dependencies to v1.8.15 ([#119](https://github.com/mashiro/otelop/issues/119)) ([03f5f48](https://github.com/mashiro/otelop/commit/03f5f48c81847a23aaf6d6c8f4a101910d0bbda9))
* **deps:** update all non-major dependencies to v2.20.1 ([#114](https://github.com/mashiro/otelop/issues/114)) ([7f7296e](https://github.com/mashiro/otelop/commit/7f7296e64d6e3e023993f3653d603dc6b47d8b33))
* **deps:** update all non-major dependencies to v3.10.0 ([#118](https://github.com/mashiro/otelop/issues/118)) ([1251dd3](https://github.com/mashiro/otelop/commit/1251dd3dc0320cd2d2e1c478256065001f55b6a8))
* **deps:** update all non-major dependencies to v4.9.0 ([#104](https://github.com/mashiro/otelop/issues/104)) ([2bcc613](https://github.com/mashiro/otelop/commit/2bcc6136614fc544ca68579d0df2c6f800037e58))
* **deps:** update dependency @fontsource-variable/geist to v5.2.9 ([#92](https://github.com/mashiro/otelop/issues/92)) ([2e8298e](https://github.com/mashiro/otelop/commit/2e8298e69a210a61a4c65711cf93383ce60a157a))
* **deps:** update dependency lucide-react to v1.16.0 ([#88](https://github.com/mashiro/otelop/issues/88)) ([f58544a](https://github.com/mashiro/otelop/commit/f58544a034157e1fb148343e382942531da5cef3))
* **deps:** update dependency lucide-react to v1.17.0 ([#102](https://github.com/mashiro/otelop/issues/102)) ([f48fef8](https://github.com/mashiro/otelop/commit/f48fef87e5a4d5323904f741c4a78d2cf0d913da))
* **deps:** update dependency shadcn to v4.8.0 ([#95](https://github.com/mashiro/otelop/issues/95)) ([57d7e3b](https://github.com/mashiro/otelop/commit/57d7e3b2b2a5fa0686896571d2d6ba68e163628e))
* **deps:** update dependency shadcn to v4.8.1 ([#99](https://github.com/mashiro/otelop/issues/99)) ([d81c356](https://github.com/mashiro/otelop/commit/d81c3563224363833696bdf5263eca1ba543fdde))
* **deps:** update module github.com/modelcontextprotocol/go-sdk to v1.6.0 ([#73](https://github.com/mashiro/otelop/issues/73)) ([5874460](https://github.com/mashiro/otelop/commit/5874460e95bb5337ddbb379216fcb226552890c4))
* **deps:** update module github.com/urfave/cli/v3 to v3.9.0 ([#83](https://github.com/mashiro/otelop/issues/83)) ([92c88af](https://github.com/mashiro/otelop/commit/92c88afddbb206a11aee6aea04304177d9bf8a45))
* **deps:** update visx monorepo to v4 ([740c624](https://github.com/mashiro/otelop/commit/740c624274ad4085320dfc9f0e20c46c0da5bb44))
* **deps:** update visx monorepo to v4 ([#116](https://github.com/mashiro/otelop/issues/116)) ([af790ae](https://github.com/mashiro/otelop/commit/af790aebe0b3af7cd8410339afc0e50eb37e2d07))
* **logs:** assign stable UUIDv7 ids to log records ([d6487b8](https://github.com/mashiro/otelop/commit/d6487b81fbd407d67faa9528c68c3d7cb9ef62c9))
* **logs:** assign stable UUIDv7 ids to log records ([#129](https://github.com/mashiro/otelop/issues/129)) ([8561e55](https://github.com/mashiro/otelop/commit/8561e558bb204cf2f65da42334fce74b76eb1e11))
* **metrics:** assign stable UUIDv7 ids to data points and merge idempotently ([56f51d0](https://github.com/mashiro/otelop/commit/56f51d05500a219bf0bf2a4f21a122fec98b321a))
* **metrics:** assign stable UUIDv7 ids to data points and merge idempotently ([#126](https://github.com/mashiro/otelop/issues/126)) ([c55bf2b](https://github.com/mashiro/otelop/commit/c55bf2b35a70c17d410e67db613a8e9354033168))

## [0.6.1](https://github.com/mashiro/otelop/compare/v0.6.0...v0.6.1) (2026-04-28)


### Bug Fixes

* **deps:** update all non-major dependencies ([#61](https://github.com/mashiro/otelop/issues/61)) ([1da3a81](https://github.com/mashiro/otelop/commit/1da3a81a6b54b631ea8db563ebcd0b693055e651))
* **deps:** update all non-major dependencies ([#65](https://github.com/mashiro/otelop/issues/65)) ([a7265d3](https://github.com/mashiro/otelop/commit/a7265d3692a3cc5ce9486a1cd6b102edc58b6048))

## [0.6.0](https://github.com/mashiro/otelop/compare/v0.5.1...v0.6.0) (2026-04-18)


### Features

* **server:** emit spa.stat and spa.serve spans ([#59](https://github.com/mashiro/otelop/issues/59)) ([fe46f65](https://github.com/mashiro/otelop/commit/fe46f65c18c2dae450e5dd1d0770677dcf70812f))
* **store:** emit ingest spans with batch counts ([#60](https://github.com/mashiro/otelop/issues/60)) ([91c575b](https://github.com/mashiro/otelop/commit/91c575b45ab3eb6d05a7c98707ff7236d9e6aead))


### Bug Fixes

* **cli:** show wall-clock uptime across system sleep ([#57](https://github.com/mashiro/otelop/issues/57)) ([414ab04](https://github.com/mashiro/otelop/commit/414ab04a07165550fc620a91903787ceb73695ba))
* **deps:** update all non-major dependencies ([#54](https://github.com/mashiro/otelop/issues/54)) ([5b51eeb](https://github.com/mashiro/otelop/commit/5b51eebf5e73853a91c2ed5ab50e543104f0cd3f))
* **deps:** update all non-major dependencies to v0.150.0 ([#55](https://github.com/mashiro/otelop/issues/55)) ([16ffc66](https://github.com/mashiro/otelop/commit/16ffc66722c297cc65c8b7561b0e81446f5c1246))


### Performance Improvements

* **frontend:** stable key for DataPointsTable rows ([#53](https://github.com/mashiro/otelop/issues/53)) ([566ac53](https://github.com/mashiro/otelop/commit/566ac53e00c2d28a8f119284c49138cbd2387500))
* **store:** cache HasError and add parent/log lookup indexes ([#47](https://github.com/mashiro/otelop/issues/47)) ([cfa5a85](https://github.com/mashiro/otelop/commit/cfa5a85ff54c2cd3bffcb78767cebd1865ab0575))
* **store:** hash series keys with maphash instead of allocating strings ([#52](https://github.com/mashiro/otelop/issues/52)) ([85cad94](https://github.com/mashiro/otelop/commit/85cad943ab5bdaa0c57a060877c8997a8b409dae))

## [0.5.1](https://github.com/mashiro/otelop/compare/v0.5.0...v0.5.1) (2026-04-14)


### Bug Fixes

* **store:** derive trace duration from full span range ([#40](https://github.com/mashiro/otelop/issues/40)) ([e44d54d](https://github.com/mashiro/otelop/commit/e44d54d9278182a3d0d68b8f76f233cccee09cc7))

## [0.5.0](https://github.com/mashiro/otelop/compare/v0.4.0...v0.5.0) (2026-04-13)


### Features

* **proxy:** add OTLP proxy forwarding ([#34](https://github.com/mashiro/otelop/issues/34)) ([8dc025f](https://github.com/mashiro/otelop/commit/8dc025fc8fc21602d9d2e17db216a0e664dec65c))
* **server:** enable WebSocket per-message compression ([#38](https://github.com/mashiro/otelop/issues/38)) ([ec6605e](https://github.com/mashiro/otelop/commit/ec6605ed8a4ae2696d6c7f4cbd4ca9b05c9c9097))


### Bug Fixes

* **collector:** normalize confmap values for static provider ([#36](https://github.com/mashiro/otelop/issues/36)) ([ace8394](https://github.com/mashiro/otelop/commit/ace8394ba7853a1c8f3c12f9a893b792370e861d))
* **store:** skip empty metrics to avoid null dataPoints over WebSocket ([#37](https://github.com/mashiro/otelop/issues/37)) ([4d2ba94](https://github.com/mashiro/otelop/commit/4d2ba94a83e75f91f83d60c2457b64440e68364b))

## [0.4.0](https://github.com/mashiro/otelop/compare/v0.3.0...v0.4.0) (2026-04-13)


### Features

* **cli:** add background daemon mode with start/stop/status ([#27](https://github.com/mashiro/otelop/issues/27)) ([245fdc1](https://github.com/mashiro/otelop/commit/245fdc1ea17975e2668049e7fab9522faea12b22))
* **cli:** add logs/restart commands and tighten config validation ([#29](https://github.com/mashiro/otelop/issues/29)) ([db06a88](https://github.com/mashiro/otelop/commit/db06a88f6eaaa3e629e8366d1e1475cb6800ab98))
* **cli:** load start defaults from TOML config and env vars ([#28](https://github.com/mashiro/otelop/issues/28)) ([cc15f73](https://github.com/mashiro/otelop/commit/cc15f733c1513f6c6eb7ddf4fd57e10d1b3d11be))


### Bug Fixes

* **deps:** update all non-major dependencies to v19.2.5 ([#23](https://github.com/mashiro/otelop/issues/23)) ([9d92bd8](https://github.com/mashiro/otelop/commit/9d92bd8ba030cbcdaeb170c350f018630eaa6b01))
* **deps:** update dependency lucide-react to v1.8.0 ([#25](https://github.com/mashiro/otelop/issues/25)) ([e43b3ea](https://github.com/mashiro/otelop/commit/e43b3eaf1c3a48ec0e55f2e67d5ccceaf4f58ebc))

## [0.3.0](https://github.com/mashiro/otelop/compare/v0.2.0...v0.3.0) (2026-04-11)


### Features

* **metrics:** delta-ize cumulative metrics and add metric catalog ([#22](https://github.com/mashiro/otelop/issues/22)) ([c02f7c3](https://github.com/mashiro/otelop/commit/c02f7c343aa98e0482b97d0ffc85364b799a2ec4))


### Bug Fixes

* **store:** skip non-finite metric data points ([#19](https://github.com/mashiro/otelop/issues/19)) ([f001292](https://github.com/mashiro/otelop/commit/f001292437c01355d09bed3a45757c450c22650c))
* **store:** stringify non-finite double attributes ([#21](https://github.com/mashiro/otelop/issues/21)) ([695fe1f](https://github.com/mashiro/otelop/commit/695fe1f3880b2fb49ed3e2e1a70606a08ff99a07))

## [0.2.0](https://github.com/mashiro/otelop/compare/v0.1.0...v0.2.0) (2026-04-11)


### Features

* **api:** add GraphQL API, migrate frontend, drop REST ([#11](https://github.com/mashiro/otelop/issues/11)) ([ddc2583](https://github.com/mashiro/otelop/commit/ddc25839e16d59850a4a1ddd4640fb179d05cb60))
* **frontend:** add Venn-style app logo and favicon ([4ae5112](https://github.com/mashiro/otelop/commit/4ae51124cfac61186b39d92b7536739ced2ce078))


### Bug Fixes

* **deps:** update all non-major dependencies ([#12](https://github.com/mashiro/otelop/issues/12)) ([1f7d0eb](https://github.com/mashiro/otelop/commit/1f7d0eb9e45f741b788ae374f5ba2513f4dfa568))

## 0.1.0 (2026-04-11)


### Features

* add --debug flag for self-telemetry and structured logging ([16345f5](https://github.com/mashiro/otelop/commit/16345f5440c348d5abf52416bf1871073abd114b))
* add brotli/gzip/deflate HTTP response compression ([27ecc4e](https://github.com/mashiro/otelop/commit/27ecc4e0955abc87cdfc7b39323d4fcae3519e43))
* add clear button to search input ([5d2e3ec](https://github.com/mashiro/otelop/commit/5d2e3ec58b8e5ae1a4fa4cd5bbdfb530c2bd55e6))
* add CLI flags for runtime configuration ([28b7732](https://github.com/mashiro/otelop/commit/28b7732ce3b7315e9b0cffdcfcf49e201e0cb3d4))
* add collapsible long values in KV component with line-clamp ([9fbe16f](https://github.com/mashiro/otelop/commit/9fbe16f13c13caca9d06f34541a47e4aba2b6317))
* add collapsible spans in waterfall view ([788b6b0](https://github.com/mashiro/otelop/commit/788b6b0cb89fcfa03c8cdea18dd1475c2ff74f6c))
* add custom observable metrics for store usage and WebSocket clients ([e53736f](https://github.com/mashiro/otelop/commit/e53736fd96f38ae411b523afb0c9665a7b19ce31))
* add description column to metrics list and include it in search ([57a2c06](https://github.com/mashiro/otelop/commit/57a2c06ab47239969c2fd0d4621a175ebf1aaf61))
* add hover tooltip to metric chart ([9f98a9b](https://github.com/mashiro/otelop/commit/9f98a9b7906b74f0a24554993615740f5967bfeb))
* add install task for backend and frontend deps ([3567b5e](https://github.com/mashiro/otelop/commit/3567b5e9fe6d748787346e0dd716bb55a9b93cc8))
* add instant custom tooltip for waterfall span labels ([fb5fe60](https://github.com/mashiro/otelop/commit/fb5fe609300bd2ff15fce3859878abd423fe125a))
* add JSON export for traces and logs with test infrastructure ([3915edf](https://github.com/mashiro/otelop/commit/3915edfb85e4dcafb975c463c2daaf5381fcc1bc))
* add light/dark/system theme switching ([7997146](https://github.com/mashiro/otelop/commit/7997146c1116f30ff32aa0add391393efc2aa178))
* add search and filtering for traces, metrics, and logs ([a0d2c05](https://github.com/mashiro/otelop/commit/a0d2c052d6ec7574c78cf6256a6e989bd32b402b))
* add service map with dependency graph visualization ([b5f490c](https://github.com/mashiro/otelop/commit/b5f490cb70bce0882c4adcd158bdc960a5bac26c))
* add status and trace ID to search filter fields ([10db463](https://github.com/mashiro/otelop/commit/10db463ef77c6f9e6e023d97ebf31eea999fe6d6))
* add store-level spans to HTTP handlers and use route-based span names ([8ece7ed](https://github.com/mashiro/otelop/commit/8ece7edaa8efac133258995ef07578a10c638b29))
* add visx tooltip to waterfall span labels ([46c2aa9](https://github.com/mashiro/otelop/commit/46c2aa9bfacffabceddca87b0c102d5c79d117a6))
* enable React Compiler for automatic memoization ([41b5ce2](https://github.com/mashiro/otelop/commit/41b5ce2ca1ba450c0c50b43bbf42473831379f83))
* group metric chart series by data point attributes ([96a5a1e](https://github.com/mashiro/otelop/commit/96a5a1ef65728c5a501d27a4195091e8d202090d))
* implement Phase 1 backend skeleton ([3001e88](https://github.com/mashiro/otelop/commit/3001e88a51aca233848fdf1d8223765ac81c0358))
* implement Phase 2 frontend foundation ([7bebf7c](https://github.com/mashiro/otelop/commit/7bebf7cfda2a638af92cd69a4fb1f8e4dc3694c3))
* implement Phase 3 detail views ([d47626f](https://github.com/mashiro/otelop/commit/d47626f1cb9429ee1930193e6bdda9700a652752))
* improve waterfall with timeline header, service indicators, and toned-down colors ([bcbb6c7](https://github.com/mashiro/otelop/commit/bcbb6c711737d63e248e8bc4a57e7449ecd0313f))
* link traces and logs by traceID for cross-navigation ([49248d3](https://github.com/mashiro/otelop/commit/49248d381de0c906b787b8b9554006ab0ff0e5fb))
* make max-data-points configurable via CLI flag ([73ff5ab](https://github.com/mashiro/otelop/commit/73ff5abc00cfef832d4176cc3ccf16f7cff2e024))
* redesign frontend with Dark Observatory theme ([ec5fa4a](https://github.com/mashiro/otelop/commit/ec5fa4a544e9526d186e84109a9a460e4f1a6324))
* **server:** log /api/* requests at debug level ([1b6a855](https://github.com/mashiro/otelop/commit/1b6a8552e6ac61b5298f7b3ae9b34bb240595663))
* sort metrics list by name by default ([19fc659](https://github.com/mashiro/otelop/commit/19fc6596eef933ef7ba428accd7ea0f7f816b668))
* sync client-side limits with server config via /api/config ([00ba91b](https://github.com/mashiro/otelop/commit/00ba91babcfaea84f45ae4a5651d495a6d67cbbf))


### Bug Fixes

* avoid closing CONNECTING WebSocket on StrictMode cleanup ([6fea52f](https://github.com/mashiro/otelop/commit/6fea52fa4c49a7eccedf65e9b3ec410e04c9b4df))
* clean up startup log output ([6111b94](https://github.com/mashiro/otelop/commit/6111b94decd5d60fadc80b18b2f0957fcfc70797))
* constrain expanded log detail row to table width ([426bdb7](https://github.com/mashiro/otelop/commit/426bdb7faf846bd6d3002786d1b3bf4a2f2d9209))
* deduplicate spans when merging traces ([6a058a0](https://github.com/mashiro/otelop/commit/6a058a0fd27ec83edaf5fe00cdc59bf06b5b6d25))
* extract shared KV component for stacked key-value layout ([7ba68b3](https://github.com/mashiro/otelop/commit/7ba68b38db25a4a79319f56f2c3b061b5470ec94))
* force text wrapping in KV values inside table cells ([58d7f48](https://github.com/mashiro/otelop/commit/58d7f487d846a63f55fbdfd4ef00ad72473e7094))
* handle invalid timestamps in span waterfall rendering ([5e6353d](https://github.com/mashiro/otelop/commit/5e6353d31ba541717e92875088577beb3e2bd6b9))
* improve color contrast across the dark theme ([fbb99f7](https://github.com/mashiro/otelop/commit/fbb99f7e049938c837b6ff0a3028b0e78f8489b7))
* improve metric chart axis readability ([ed8775b](https://github.com/mashiro/otelop/commit/ed8775bee067b35eb58b09cf565e6e7bf892f8ee))
* improve startup banner formatting ([46f1809](https://github.com/mashiro/otelop/commit/46f1809e25beb57e09f7ea6a558e008a973c47ee))
* improve waterfall tooltip style and remove truncation ([fd5ebc4](https://github.com/mashiro/otelop/commit/fd5ebc45849a8872fb177ab313485c3e2e7f3f02))
* increase horizontal padding on table cells ([19ae674](https://github.com/mashiro/otelop/commit/19ae674e0f1f799dd7f1f9c5d69dbd94c09546d1))
* keep metric detail view updated and reduce tab-content spacing ([4ba1975](https://github.com/mashiro/otelop/commit/4ba1975e87f4fecb310925860ae4125eed1a17f6))
* lighten detail view backgrounds for better readability ([57cc93b](https://github.com/mashiro/otelop/commit/57cc93ba24974ca2ff2cbc5fc80772f9e354e32a))
* make table header sticky so it stays visible while scrolling ([ee996a3](https://github.com/mashiro/otelop/commit/ee996a3e1b3f59ed9db4a860541bb900257d7dd4))
* merge metric data points for same service and name ([7dc6c06](https://github.com/mashiro/otelop/commit/7dc6c0662b05228b5d41929ef9047057de91ed05))
* metric chart tooltip shows all series, fix line rendering ([77f0fa8](https://github.com/mashiro/otelop/commit/77f0fa89f6d88936f2762ca2866248ee1d1d1d89))
* **metric-detail:** make the outer scroll area actually scroll ([#5](https://github.com/mashiro/otelop/issues/5)) ([af7bb7b](https://github.com/mashiro/otelop/commit/af7bb7bc4bf8751bc7a1ce1c6cea5777ee3a7cdf))
* migrate to @rolldown/plugin-babel and pin dependency versions ([4fd5ea9](https://github.com/mashiro/otelop/commit/4fd5ea93990d33a73e475468c7c9a8209733329c))
* move log JSON button to absolute position and enable debug in dev ([6c5d0a1](https://github.com/mashiro/otelop/commit/6c5d0a1874eaeab08dadcdadedf1726d80267205))
* pin Span Details header with close button above scroll area ([8145c8a](https://github.com/mashiro/otelop/commit/8145c8a51014a6dd1c1d518e9919824b8b9738d7))
* position duration label based on bar position to avoid overflow ([ea6bf52](https://github.com/mashiro/otelop/commit/ea6bf52c625609a9ee7d0fbc7be880b6f76590bc))
* prevent duplicate WebSocket connections in React StrictMode ([62f2a24](https://github.com/mashiro/otelop/commit/62f2a241e83b6658d1627592463ae495f4e5117e))
* prevent layout shift on tab switch with stable scrollbar gutter and fade-only animation ([6e88bcd](https://github.com/mashiro/otelop/commit/6e88bcdbfad9555ffe01118a24e3021b85f2a68c))
* prevent long log body from stretching detail layout ([8dce6cf](https://github.com/mashiro/otelop/commit/8dce6cf96a1f5f3cfeb5d9a57845de43173c15dc))
* remove leading blank line from startup banner ([4dfa2a7](https://github.com/mashiro/otelop/commit/4dfa2a7dfbd551d838694717cfe586e1ed34a3cf))
* remove overflow-x-auto from table container to enable sticky header ([993fcf1](https://github.com/mashiro/otelop/commit/993fcf1431736f22103db60bd267b3f155ea5cb9))
* remove SVG glow filter that clipped metric chart lines ([306b686](https://github.com/mashiro/otelop/commit/306b686af565e42ca5acca9ef119428179b9cf93))
* render waterfall tooltip in HTML layer outside ScrollArea ([7bba837](https://github.com/mashiro/otelop/commit/7bba837aec3f15041942d732f1e41b402b1b482d))
* resolve all lint and type errors ([bba1ebe](https://github.com/mashiro/otelop/commit/bba1ebe79c39fdd6ea201b27b5c09a2603ab6f78))
* restore log list scrolling with min-h-0 on ScrollArea ([46cdb21](https://github.com/mashiro/otelop/commit/46cdb2128a8c346b6daff8de69d6c0fc12b67382))
* restore scrollbar-gutter stable lost during CSS reorder ([841e985](https://github.com/mashiro/otelop/commit/841e9851cea7c45b1f15a6c406f2aae1c506051d))
* restore search clear button and persist input across tab switches ([d1636f6](https://github.com/mashiro/otelop/commit/d1636f66920180010f7ca4a90691b472862d40c6))
* restore stagger-row fade-in animation lost during CSS reorder ([b9dacc2](https://github.com/mashiro/otelop/commit/b9dacc21ced3783278d0be28d844755475033112))
* restore tab active colors in dark mode overridden by shadcn defaults ([58f58eb](https://github.com/mashiro/otelop/commit/58f58eb92e0149b59835044d1a28319226caecc5))
* rewrite SearchFilter without useEffect to fix input clearing bug ([8b51601](https://github.com/mashiro/otelop/commit/8b516018d03f4c16c691a6fc306ab27319b7b2b8))
* set cursor pointer on all interactive elements ([1fb42b9](https://github.com/mashiro/otelop/commit/1fb42b964275fe90b93d4e18312bd1263d13ac6b))
* show only span name in waterfall label, full name in tooltip ([ecb5de0](https://github.com/mashiro/otelop/commit/ecb5de0c915471b0c051c81dbf9b32a679f0a069))
* skip compression middleware for WebSocket upgrades ([0add5e2](https://github.com/mashiro/otelop/commit/0add5e29908e6fc586f75aae48f204f3292bb512))
* **store:** return empty slice from RingBuffer.Page when empty ([#3](https://github.com/mashiro/otelop/issues/3)) ([5075512](https://github.com/mashiro/otelop/commit/5075512a105c294c5e2260e48d648eda9fb681fa))
* style startup banner with bold cyan app name ([27f24fc](https://github.com/mashiro/otelop/commit/27f24fcae3bc131a8708b5344cccc13bf4a77c9f))
* suppress WebSocket error on React StrictMode double-mount ([d807afc](https://github.com/mashiro/otelop/commit/d807afca3593720592df5a75c2774951efe03a60))
* unify timeline tick units, add right edge label, and visible grid lines ([0baa8ba](https://github.com/mashiro/otelop/commit/0baa8ba6c7bb13d1b0f4efaa72777091ba0f46ba))
* use glass-card for detail views to match list containers ([7a0948b](https://github.com/mashiro/otelop/commit/7a0948b9a53bd835c2dfccc104add5b480cf00c7))
* use root span time range for waterfall scale ([8a720d7](https://github.com/mashiro/otelop/commit/8a720d7db3b7957cbe75bb22a80881a931be2983))
* use stacked key-value layout in span detail attributes ([43755cc](https://github.com/mashiro/otelop/commit/43755cc37362ddcfc72e260885cc9096253ff531))
* use Temporal API for nanosecond-precision waterfall rendering ([7e8721b](https://github.com/mashiro/otelop/commit/7e8721bfebab2035c6eb5ffa39940cc0c5c5e5fd))
