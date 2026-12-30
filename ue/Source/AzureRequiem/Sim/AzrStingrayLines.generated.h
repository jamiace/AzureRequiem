// 由 tools/ue/export-stingray-lines.mjs 從 src/game/Stingray.ts 產生，不要手改
#pragma once
#define AZR_S2_V \
  {"brief", {RunStep("01001"), RunStep("01002"), RunStep("01003"), RunStep("01004"), RunStep("01005"), RunStep("01006"), RunStep("01007"), RunStep("01008"), RunStep("01009"), RunStep(1.0), RunStep("01010"), RunStep("01011")}}, \
  {"w1Contact", {RunStep("02001C"), RunStep("02002"), RunStep("02003"), RunStep("02004"), RunStep("02005")}}, \
  {"w1At15", {RunStep("02006")}}, \
  {"w1Two", {RunStep("02007")}}, \
  {"e1", {RunStep(2.0), RunStep("02008"), RunStep("02009"), RunStep("02010"), RunStep("02011"), RunStep(1.5), RunStep("02012"), RunStep("02013B"), RunStep("02014"), RunStep("02015")}}, \
  {"ravenIn", {RunStep("03001"), RunStep("03002"), RunStep("03003"), RunStep("03004"), RunStep("03005"), RunStep(1.0), RunStep("03006"), RunStep("03007")}}, \
  {"ravenDrones", {RunStep("03008"), RunStep("03009"), RunStep("03010B"), RunStep("03011"), RunStep("03012"), RunStep("03013D"), RunStep("03014"), RunStep("03015")}}, \
  {"ravenClose", {RunStep("03016"), RunStep("03017B"), RunStep("03018"), RunStep("03019"), RunStep("03020")}}, \
  {"w2Front", {RunStep("04001")}}, \
  {"w2FrontB", {RunStep("04002"), RunStep("04003"), RunStep(1.0), RunStep("04004B"), RunStep("04005")}}, \
  {"w2Pass", {RunStep("04006"), RunStep("04007"), RunStep("04008"), RunStep("04009B")}}, \
  {"w2Fighters", {RunStep("04010"), RunStep("04011"), RunStep("04012")}}, \
  {"w2Four", {RunStep("04013"), RunStep("04014")}}, \
  {"e2", {RunStep(2.0), RunStep("04015"), RunStep("04016")}}, \
  {"lost1", {RunStep("05001"), RunStep("05002"), RunStep("05003"), RunStep("05004")}}, \
  {"lost2", {RunStep("05005"), RunStep("05006"), RunStep("05007"), RunStep("05008"), RunStep("05009"), RunStep("05010"), RunStep("05011"), RunStep(1.5), RunStep("05012"), RunStep("05013B"), RunStep("05014"), RunStep("05015C"), RunStep("05016"), RunStep("05027B")}}, \
  {"lost3", {RunStep(5.0), RunStep("05017"), RunStep(2.0), RunStep("05018"), RunStep(2.0), RunStep("05019B"), RunStep("05020"), RunStep("05021D"), RunStep("05022"), RunStep("05023"), RunStep("05024B"), RunStep(1.5), RunStep("05025C"), RunStep("05026B")}}, \
  {"jam1", {RunStep("05028"), RunStep("05029B")}}, \
  {"arrive", {RunStep("06001B"), RunStep(1.0), RunStep("06003B"), RunStep("06004C")}}, \
  {"search40", {RunStep("06006"), RunStep("06007")}}, \
  {"search90", {RunStep("06009B")}}, \
  {"trails", {RunStep("07007"), RunStep("07008"), RunStep("07011"), RunStep("07020")}}, \
  {"glass", {RunStep("08006?"), RunStep("08007"), RunStep("08008"), RunStep("07021"), RunStep("07022")}}, \
  {"shot1", {RunStep("07013B"), RunStep("07024")}}, \
  {"shot2", {RunStep("07017"), RunStep("07026"), RunStep("07027")}}, \
  {"collect", {RunStep("07028"), RunStep("08016"), RunStep("08015"), RunStep("08017")}}, \
  {"anIn", {RunStep("08019")}}, \
  {"an50", {RunStep("08020")}}, \
  {"anLost1", {RunStep("08021")}}, \
  {"anLostA", {RunStep("08022")}}, \
  {"anLostB", {RunStep("08023")}}, \
  {"anDone", {RunStep("08024")}}, \
  {"ident", {RunStep(3.0), RunStep("08025"), RunStep("08026"), RunStep("08027A"), RunStep("08028"), RunStep("08029"), RunStep("08030"), RunStep("08038"), RunStep("08039"), RunStep(1.5), RunStep("08047")}}, \
  {"probe", {RunStep(3.0), RunStep("09070"), RunStep("09071"), RunStep("09072"), RunStep("09073"), RunStep("09074")}}, \
  {"ic4", {RunStep("09007")}}, \
  {"ic6", {RunStep("09008"), RunStep("09009"), RunStep("09010")}}, \
  {"ic8", {RunStep("09011")}}, \
  {"outline", {RunStep("09054")}}, \
  {"ic10", {RunStep("09012"), RunStep("09013"), RunStep("09014")}}, \
  {"ic10b", {RunStep("09058"), RunStep("09016"), RunStep("09017"), RunStep("09018"), RunStep("09019")}}, \
  {"nudgeA", {RunStep("09020")}}, \
  {"nudgeB", {RunStep("09021")}}, \
  {"est2", {RunStep("09022")}}, \
  {"est3", {RunStep("09023")}}, \
  {"est4", {RunStep("09024")}}, \
  {"estSoon", {RunStep("09025")}}, \
  {"estEarly", {RunStep("09026")}}, \
  {"estLate", {RunStep("09027")}}, \
  {"reset1", {RunStep("09028")}}, \
  {"resetA", {RunStep("09029")}}, \
  {"resetB", {RunStep("09030")}}, \
  {"resetC", {RunStep("09031")}}, \
  {"revealCine", {RunStep(0.5), RunStep("09032"), RunStep("09061")}}, \
  {"revealAfter", {RunStep("09075"), RunStep("09034"), RunStep("09035"), RunStep("09036"), RunStep("09062"), RunStep("09063"), RunStep("09064"), RunStep("09065"), RunStep("09066"), RunStep("09067"), RunStep("09076")}}, \
  {"missionChg", {RunStep("09077"), RunStep("08042"), RunStep("08043"), RunStep("09068"), RunStep("09039")}}, \
  {"firstCloak", {RunStep("10001"), RunStep("10002"), RunStep("10003B"), RunStep("10004"), RunStep("10005")}}, \
  {"aagun1", {RunStep("10006")}}, \
  {"aam1", {RunStep("10007B")}}, \
  {"laser1", {RunStep("10008"), RunStep("10009")}}, \
  {"icpt1", {RunStep("10010"), RunStep("10011")}}, \
  {"decloak4", {RunStep("10012")}}, \
  {"b60", {RunStep("10013B"), RunStep("10014"), RunStep("10015")}}, \
  {"p2", {RunStep("10060"), RunStep("10061"), RunStep("10062A"), RunStep("10063"), RunStep("10064")}}, \
  {"uav2", {RunStep("10065"), RunStep("10066"), RunStep("10067")}}, \
  {"uav3", {RunStep("10068"), RunStep("10069")}}, \
  {"p3", {RunStep("10071")}}, \
  {"charge1", {RunStep("10075"), RunStep("10076"), RunStep("10077"), RunStep("10078"), RunStep("10079"), RunStep("10080")}}, \
  {"beam1", {RunStep("10081"), RunStep("10082"), RunStep("10083"), RunStep(2.0), RunStep("10084")}}, \
  {"beam2", {RunStep("10085"), RunStep("10086"), RunStep("10087")}}, \
  {"beam3", {RunStep("10088"), RunStep("10089"), RunStep("10090"), RunStep("10091"), RunStep("10092"), RunStep("10093")}}, \
  {"beamMiss", {RunStep("10094")}}, \
  {"p3r", {RunStep("10108"), RunStep("10109")}}, \
  {"p4", {RunStep("10107"), RunStep("10110B")}}, \
  {"p4b", {RunStep("10111")}}, \
  {"emHint", {RunStep("10112B"), RunStep("10113")}}, \
  {"emDown", {RunStep("10114"), RunStep("10115"), RunStep("10116"), RunStep(1.0), RunStep("10117")}}, \
  {"hp0", {RunStep("10118"), RunStep("10119"), RunStep("10120"), RunStep("10121")}}, \
  {"lastEng", {RunStep("10122")}}, \
  {"downA", {RunStep("11001"), RunStep("11002"), RunStep(1.2), RunStep("11003")}}, \
  {"downC", {RunStep("11004"), RunStep(1.5), RunStep("11005A"), RunStep(1.5), RunStep("11006"), RunStep("11007"), RunStep("11008"), RunStep("11009"), RunStep(1.5), RunStep("11010"), RunStep("11011"), RunStep(1.5), RunStep("11012B"), RunStep("11013B"), RunStep("11014B"), RunStep("11015")}}, \
  {"supOut", {RunStep("12001"), RunStep("12002")}}, \
  {"supInA", {RunStep("12003")}}, \
  {"supInB", {RunStep("12004")}}, \
  {"supInC", {RunStep("12005")}}
#define AZR_S2_KILL \
  {"ciws", {"10016", "10017", "10018"}}, \
  {"sam", {"10021", "10022"}}, \
  {"aagun", {"10024", "10025", "10026"}}, \
  {"engine", {"10031", "10032"}}
#define AZR_S2_PIN \
  {"wing1", {{"10038", "10039"}, {"10040", "10041"}, {}, {}, {}, {}, {}}}, \
  {"wing3", {{"10042", "10043"}, {"10044", "10045"}, {"10046", "10047"}, {"10048", "10049"}, {"10050", "10051"}, {}, {}}}, \
  {"wing2", {{"10052"}, {"10053", "10054", "10055"}, {}, {}, {}, {"10056"}, {"10057"}}}
#define AZR_S2_OPEN "M2-09061", "M2-09063", "M2-09066", "M2-09076"
#define AZR_S2_DIST \
  {400.0, {"10123A"}}, \
  {300.0, {"10124A"}}, \
  {200.0, {"10125A"}}, \
  {100.0, {"10126A"}}, \
  {50.0, {"10127A", "10128"}}, \
  {40.0, {"10129"}}, \
  {30.0, {"10130"}}, \
  {20.0, {"10131"}}, \
  {10.0, {"10132"}}, \
  {5.0, {"10133"}}
