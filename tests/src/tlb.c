// Type libraries and IDispatch through type information. `tlb.exe make` (on Windows) writes tests/data/test.tlb.
#define COBJMACROS
#include <windows.h>
#include <ole2.h>
#include <oleauto.h>
#include <stdio.h>
static const GUID LIB = {0x5d0a1c10, 0x1111, 0x4a4a, {1, 2, 3, 4, 5, 6, 7, 8}}, IFOO = {0x5d0a1c11, 0x1111, 0x4a4a, {1, 2, 3, 4, 5, 6, 7, 8}};
static void fn(ICreateTypeInfo *c, int k, MEMBERID id, INVOKEKIND inv, VARTYPE ret, int n, VARTYPE *t, wchar_t **names) {
  ELEMDESC e[4] = {0}; FUNCDESC f = {0}; for (int i = 0; i < n; i++) { e[i].tdesc.vt = t[i]; e[i].paramdesc.wParamFlags = PARAMFLAG_FIN; }
  f.memid = id; f.lprgelemdescParam = e; f.funckind = FUNC_DISPATCH; f.invkind = inv; f.callconv = CC_STDCALL; f.cParams = n; f.elemdescFunc.tdesc.vt = ret;
  printf("add %lx", ICreateTypeInfo_AddFuncDesc(c, k, &f)); printf(" names %lx\n", ICreateTypeInfo_SetFuncAndParamNames(c, k, names, inv == INVOKE_PROPERTYPUT ? 1 : n + 1));
}
static int make(void) {
  ICreateTypeLib2 *l; ICreateTypeInfo *c; printf("create %lx\n", CreateTypeLib2(SYS_WIN32, L"test.tlb", &l)); ICreateTypeLib2_SetName(l, L"TestLib"); ICreateTypeLib2_SetGuid(l, &LIB); ICreateTypeLib2_SetVersion(l, 2, 3); ICreateTypeLib2_SetLcid(l, 0); ICreateTypeLib2_SetDocString(l, L"A test library");
  ICreateTypeLib2_CreateTypeInfo(l, L"IFoo", TKIND_DISPATCH, &c); ICreateTypeInfo_SetGuid(c, &IFOO); ICreateTypeInfo_SetDocString(c, L"Foo object");
  VARTYPE a[] = {VT_I4, VT_BSTR}, b[] = {VT_R8}; wchar_t *n1[] = {L"Add", L"count", L"label"}, *n2[] = {L"Width"}, *n3[] = {L"Width", L"value"};
  fn(c, 0, 5, INVOKE_FUNC, VT_I4, 2, a, n1); fn(c, 1, 9, INVOKE_PROPERTYGET, VT_R8, 0, 0, n2); fn(c, 2, 9, INVOKE_PROPERTYPUT, VT_VOID, 1, b, n3); ICreateTypeInfo_LayOut(c); ICreateTypeInfo_Release(c);
  ICreateTypeLib2_CreateTypeInfo(l, L"Color", TKIND_ENUM, &c); for (int i = 0; i < 3; i++) { VARIANT v; VariantInit(&v); v.vt = VT_I4; v.lVal = 10 * i - 5; VARDESC d = {0}; d.memid = i; d.varkind = VAR_CONST; d.lpvarValue = &v; d.elemdescVar.tdesc.vt = VT_I4; ICreateTypeInfo_AddVarDesc(c, i, &d); wchar_t *nm[] = {L"red", L"green", L"blue"}; ICreateTypeInfo_SetVarName(c, i, nm[i]); } ICreateTypeInfo_LayOut(c); ICreateTypeInfo_Release(c);
  printf("save %lx\n", ICreateTypeLib2_SaveAllChanges(l)); ICreateTypeLib2_Release(l); return 0;
}
int main(int argc, char **argv) {
  CoInitialize(0); if (argc > 1) return make();
  ITypeLib *l; HRESULT h = LoadTypeLibEx(L"test.tlb", REGKIND_NONE, &l); printf("load %lx\n", h); if (h) return 1; printf("missing %lx\n", LoadTypeLibEx(L"none.tlb", REGKIND_NONE, (ITypeLib **)&argv));
  TLIBATTR *la; ITypeLib_GetLibAttr(l, &la); printf("lib %d.%d guid %d count %d\n", la->wMajorVerNum, la->wMinorVerNum, IsEqualGUID(&la->guid, &LIB), ITypeLib_GetTypeInfoCount(l)); ITypeLib_ReleaseTLibAttr(l, la);
  BSTR n, d; ITypeLib_GetDocumentation(l, -1, &n, &d, 0, 0); printf("doc %ls | %ls\n", n, d);
  for (int i = 0; i < ITypeLib_GetTypeInfoCount(l); i++) {
    ITypeInfo *t; TYPEATTR *a; ITypeLib_GetTypeInfo(l, i, &t); ITypeInfo_GetTypeAttr(t, &a); ITypeInfo_GetDocumentation(t, -1, &n, &d, 0, 0); printf("type %ls kind %d funcs %d vars %d | %ls\n", n, a->typekind, a->cFuncs, a->cVars, d ? d : L"-");
    for (int k = 0; k < a->cFuncs; k++) { FUNCDESC *f; BSTR nm[5]; UINT c = 0; if (ITypeInfo_GetFuncDesc(t, k, &f)) continue; ITypeInfo_GetNames(t, f->memid, nm, 5, &c); printf("  %ld inv %d ret %d params", f->memid, f->invkind, f->elemdescFunc.tdesc.vt); for (int q = 0; q < f->cParams; q++) printf(" %d", f->lprgelemdescParam[q].tdesc.vt); for (UINT q = 0; q < c; q++) printf(" %ls", nm[q]); puts(""); ITypeInfo_ReleaseFuncDesc(t, f); }
    for (int k = 0; k < a->cVars; k++) { VARDESC *v; UINT c; ITypeInfo_GetVarDesc(t, k, &v); ITypeInfo_GetNames(t, v->memid, &n, 1, &c); printf("  %ls = %ld\n", n, v->lpvarValue->lVal); ITypeInfo_ReleaseVarDesc(t, v); }
    ITypeInfo_ReleaseTypeAttr(t, a); ITypeInfo_Release(t);
  }
  ITypeInfo *t; h = ITypeLib_GetTypeInfoOfGuid(l, &IFOO, &t); printf("by guid %lx", h); wchar_t *ns[] = {L"add", L"LABEL", L"count"}; MEMBERID m[3]; h = ITypeInfo_GetIDsOfNames(t, ns, 3, m); printf(" ids %lx %ld %ld %ld", h, m[0], m[1], m[2]); wchar_t *no[] = {L"nothing"}; printf(" unknown %lx\n", ITypeInfo_GetIDsOfNames(t, no, 1, m)); ITypeInfo_Release(t);
  BOOL is; wchar_t q[20] = L"wIDTH"; USHORT found = 1; ITypeInfo *ft; MEMBERID fm; h = ITypeLib_FindName(l, q, 0, &ft, &fm, &found); printf("find %lx %d id %ld\n", h, found, found ? fm : 0); wcscpy(q, L"Color"); ITypeLib_IsName(l, q, 0, &is); printf("isname %d\n", is); ITypeLib_Release(l); return 0;
}
