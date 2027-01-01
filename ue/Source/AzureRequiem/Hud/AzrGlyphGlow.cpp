#include "AzrGlyphGlow.h"

#include "Misc/FileHelper.h"
#include "RenderingThread.h"

THIRD_PARTY_INCLUDES_START
#include <ft2build.h>
#include FT_FREETYPE_H
THIRD_PARTY_INCLUDES_END

namespace
{
constexpr int32 Em = 32, Cell = 64, Over = 2, Cols = 32, Rows = 80, Fine = Cell * Over;      // 貼圖 2048×5120（40 MB）；一個字兩格（貼著筆畫的光、外面的柔光），放得下 1,280 個字。三關的台詞和任務文字約 1,020 個中文字；以前只有 384 個，滿了就全部重做，玩到後面字幕一換就停
static_assert(Cell == int32(Em * FAzrGlyphGlow::Span));
// 光的樣子（以字級為 1）【提案】：貼著筆畫的一圈細光，加上一層淡的柔光；窄縫裡只留幾成
constexpr float NearAmp = .30f, NearWidth = .06f, SoftAmp = .24f, SoftWidth = .20f, GapWidth = .15f, GapKeep = .12f, WideSigma = .36f;

/** 每一點到最近的「有」有多遠（點）；Felzenszwalb 的兩趟做法 */
void Distance(const TArray<uint8>& On, TArray<float>& D)
{
	constexpr float Big = 1e8f; const int32 N = Fine; D.SetNumUninitialized(N * N); for (int32 I = 0; I < N * N; I++) D[I] = On[I] ? 0 : Big;
	float F[Fine], Z[Fine + 1]; int32 V[Fine];
	const auto Pass = [&](int32 Start, int32 Step) {
		for (int32 I = 0; I < N; I++) F[I] = D[Start + I * Step];
		int32 K = 0; V[0] = 0; Z[0] = -Big; Z[1] = Big;
		for (int32 Q = 1; Q < N; Q++)
		{
			float S; for (;;) { const int32 P = V[K]; S = ((F[Q] + float(Q * Q)) - (F[P] + float(P * P))) / float(2 * (Q - P)); if (S > Z[K] || K == 0) break; K--; }
			if (S <= Z[K]) { V[0] = Q; K = 0; Z[1] = Big; } else { K++; V[K] = Q; Z[K] = S; Z[K + 1] = Big; }
		}
		K = 0; for (int32 Q = 0; Q < N; Q++) { while (Z[K + 1] < Q) K++; D[Start + Q * Step] = float((Q - V[K]) * (Q - V[K])) + F[V[K]]; } };
	for (int32 X = 0; X < N; X++) Pass(X, N); for (int32 Y = 0; Y < N; Y++) Pass(Y * N, 1);
	for (float& X : D) X = FMath::Sqrt(X);
}
}  // namespace

struct FAzrGlyphGlow::FFaces
{
	FT_Library Lib = nullptr; TArray<FT_Face> All; TArray<TUniquePtr<TArray<uint8>>> Data;
	FFaces() { if (FT_Init_FreeType(&Lib)) Lib = nullptr; }
	~FFaces() { for (FT_Face F : All) FT_Done_Face(F); if (Lib) FT_Done_FreeType(Lib); }
};

FAzrGlyphGlow::FAzrGlyphGlow() : Faces(MakeUnique<FFaces>())
{
	Pixels.SetNumZeroed(Cols * Cell * Rows * Cell * 4); UTexture2D* T = UTexture2D::CreateTransient(Cols * Cell, Rows * Cell, PF_B8G8R8A8); if (!T) return;
	T->Filter = TF_Bilinear; T->SRGB = true; T->AddressX = T->AddressY = TA_Clamp; T->NeverStream = true;
	FMemory::Memzero(T->GetPlatformData()->Mips[0].BulkData.Lock(LOCK_READ_WRITE), Pixels.Num()); T->GetPlatformData()->Mips[0].BulkData.Unlock(); T->UpdateResource();
	Tex.Reset(T); Brush.SetResourceObject(T); Brush.ImageSize = FVector2f(Cols * Cell, Rows * Cell); Brush.DrawAs = ESlateBrushDrawType::Image;
}

FAzrGlyphGlow::~FAzrGlyphGlow() = default;

void FAzrGlyphGlow::AddFont(const FString& File)
{
	if (!Faces->Lib) return; TUniquePtr<TArray<uint8>> D = MakeUnique<TArray<uint8>>(); FT_Face F = nullptr;
	if (!FFileHelper::LoadFileToArray(*D, *File) || FT_New_Memory_Face(Faces->Lib, D->GetData(), D->Num(), 0, &F)) { UE_LOG(LogTemp, Warning, TEXT("抬頭顯示：光暈讀不到字型 %s"), *File); return; }
	FT_Set_Pixel_Sizes(F, 0, Em * Over); Faces->All.Add(F); Faces->Data.Add(MoveTemp(D));
}

const FAzrGlyphGlow::FCell& FAzrGlyphGlow::Find(TCHAR C)
{
	if (const FCell* Have = Cells.Find(C)) return *Have;
	if (Used + 2 > Cols * Rows) { UE_LOG(LogTemp, Warning, TEXT("抬頭顯示：光暈的貼圖滿了（%d 個字），從頭放"), Cells.Num()); Cells.Reset(); Used = 0; }
	FCell New; if (Tex.IsValid()) Bake(C, New); return Cells.Add(C, New);
}

void FAzrGlyphGlow::Step(double Ms)
{
	if (Next >= Todo.Len()) return; const double T0 = FPlatformTime::Seconds(); double Now = T0;
	while (Next < Todo.Len() && (Now - T0) * 1000 < Ms) { const TCHAR C = Todo[Next++]; if (!Cells.Contains(C)) { Find(C); Now = FPlatformTime::Seconds(); } }
	Flush(); Spent += Now - T0; if (Next >= Todo.Len()) UE_LOG(LogTemp, Display, TEXT("抬頭顯示：字的光暈先做好了，共 %d 個字，花 %.0f 毫秒"), Cells.Num(), Spent * 1000);
}

void FAzrGlyphGlow::Bake(TCHAR C, FCell& Out)
{
	FT_Face Face = nullptr; FT_UInt Glyph = 0; for (FT_Face F : Faces->All) if ((Glyph = FT_Get_Char_Index(F, FT_ULong(C))) != 0) { Face = F; break; }
	if (!Face || FT_Load_Glyph(Face, Glyph, FT_LOAD_NO_HINTING | FT_LOAD_NO_BITMAP | FT_LOAD_RENDER)) return;
	const FT_GlyphSlot G = Face->glyph; const FT_Bitmap& B = G->bitmap; if (!B.width || !B.rows || B.pixel_mode != FT_PIXEL_MODE_GRAY) return;
	TArray<uint8> Ink, Far; Ink.SetNumZeroed(Fine * Fine); Far.SetNumZeroed(Fine * Fine); const int32 X0 = int32(Pad * Em * Over) + G->bitmap_left, Y0 = int32((Pad + Ascent) * Em * Over) - G->bitmap_top;
	for (int32 Y = 0; Y < int32(B.rows); Y++) for (int32 X = 0; X < int32(B.width); X++) { const int32 U = X0 + X, W = Y0 + Y; if (U >= 0 && W >= 0 && U < Fine && W < Fine) Ink[W * Fine + U] = B.buffer[Y * B.pitch + X] >= 128; }
	// 窄縫：把筆畫往外撐 GapWidth 再縮回來，還蓋住的地方就是夾在筆畫中間的縫
	TArray<float> D, Out2; Distance(Ink, D); const float R = GapWidth * Em * Over; for (int32 I = 0; I < Fine * Fine; I++) Far[I] = D[I] > R; Distance(Far, Out2);
	const int32 At = Used++, Px = At % Cols * Cell, Py = At / Cols * Cell; const float Unit = 1.f / (Em * Over);
	for (int32 Y = 0; Y < Cell; Y++) for (int32 X = 0; X < Cell; X++)
	{
		float Sum = 0; for (int32 J = 0; J < Over; J++) for (int32 I = 0; I < Over; I++)
		{
			const int32 K = (Y * Over + J) * Fine + X * Over + I; const float Dist = D[K] * Unit, Gap = FMath::SmoothStep(-.02f, .04f, (Out2[K] - R) * Unit), N = Dist / NearWidth, S = Dist / SoftWidth;
			Sum += (NearAmp * FMath::Exp(-N) + SoftAmp * FMath::Exp(-S * S)) * FMath::Lerp(1.f, GapKeep, Gap);
		}
		const int32 Edge = FMath::Min(FMath::Min(X, Y), Cell - 1 - FMath::Max(X, Y));
		uint8* P = &Pixels[((Py + Y) * Cols * Cell + Px + X) * 4]; P[0] = P[1] = P[2] = 255; P[3] = Edge < 1 ? 0 : uint8(255 * FMath::Clamp(Sum / (Over * Over), 0.f, 1.f) + .5f);
	}
	Uv(At, Out.Uv0, Out.Uv1); Out.bInk = true; Dirty.Add(At);
	// 外面的柔光：筆畫整個模糊開，沒有邊；筆畫多的字不會比較亮
	constexpr int32 Ew = int32(Cell / WideSpan); TArray<float> W, H; W.SetNumZeroed(Cell * Cell); H.SetNumZeroed(Cell * Cell); const int32 Shift = int32((WidePad - Pad) * Ew);
	for (int32 I = 0; I < Fine * Fine; I++) if (Ink[I]) W[(Shift + I / Fine * Ew / (Em * Over)) * Cell + Shift + I % Fine * Ew / (Em * Over)] += 1;
	constexpr int32 Reach = 20; float Ker[Reach + 1]; for (int32 I = 0; I <= Reach; I++) Ker[I] = FMath::Exp(-.5f * FMath::Square(I / (WideSigma * Ew)));
	const auto Blur = [&](const TArray<float>& A, TArray<float>& B, int32 Sx, int32 Sy) { for (int32 Y = 0; Y < Cell; Y++) for (int32 X = 0; X < Cell; X++) { float V = 0; for (int32 T = -Reach; T <= Reach; T++) { const int32 U = X + T * Sx, Z = Y + T * Sy; if (U >= 0 && Z >= 0 && U < Cell && Z < Cell) V += A[Z * Cell + U] * Ker[FMath::Abs(T)]; } B[Y * Cell + X] = V; } };
	Blur(W, H, 1, 0); Blur(H, W, 0, 1); const float Top = FMath::Max(1e-6f, FMath::Max(W));
	const int32 Aw = Used++, Qx = Aw % Cols * Cell, Qy = Aw / Cols * Cell;
	for (int32 Y = 0; Y < Cell; Y++) for (int32 X = 0; X < Cell; X++)
	{
		const int32 Edge = FMath::Min(FMath::Min(X, Y), Cell - 1 - FMath::Max(X, Y)); uint8* P = &Pixels[((Qy + Y) * Cols * Cell + Qx + X) * 4]; P[0] = P[1] = P[2] = 255;
		P[3] = uint8(255 * W[Y * Cell + X] / Top * FMath::SmoothStep(0.f, 8.f, float(Edge)) + .5f);
	}
	Uv(Aw, Out.Wide0, Out.Wide1); Dirty.Add(Aw);
}

void FAzrGlyphGlow::Uv(int32 At, FVector2f& A, FVector2f& B) const { A = FVector2f(float(At % Cols) / Cols, float(At / Cols) / Rows); B = A + FVector2f(1.f / Cols, 1.f / Rows); }

void FAzrGlyphGlow::Flush()
{
	if (Dirty.IsEmpty() || !Tex.IsValid()) return;
	int32 R0 = Rows, R1 = 0; for (const int32 I : Dirty) { R0 = FMath::Min(R0, I / Cols); R1 = FMath::Max(R1, I / Cols + 1); } Dirty.Reset();
	const int32 Pitch = Cols * Cell * 4, Bytes = (R1 - R0) * Cell * Pitch; uint8* Copy = static_cast<uint8*>(FMemory::Malloc(Bytes)); FMemory::Memcpy(Copy, &Pixels[R0 * Cell * Pitch], Bytes);
	Tex->UpdateTextureRegions(0, 1, new FUpdateTextureRegion2D(0, R0 * Cell, 0, 0, Cols * Cell, (R1 - R0) * Cell), Pitch, 4, Copy, [](uint8* Data, const FUpdateTextureRegion2D* Region) { FMemory::Free(Data); delete Region; });
}
