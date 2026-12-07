-- deploy: contract (drops platform.lab_image_mirror, which the console before this release reads; the portal's ADR 0488)

drop table if exists platform.lab_image_mirror;
