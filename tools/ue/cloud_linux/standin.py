import unreal as U
E=U.EditorAssetLibrary; R="/Game/AzrWeather/Materials/"
for n in ("M_AzrCloudReal","M_AzrCloudKit"):
    if not E.does_asset_exist(R+n):
        a=E.duplicate_asset(R+"M_AzrCloudVol",R+n); E.save_loaded_asset(a); print("[standin]",n,a is not None)
