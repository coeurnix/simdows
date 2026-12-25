#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
static int cmp(const void*a,const void*b){return *(int*)a-*(int*)b;}
int main(int c,char**v){int i,a[10];printf("hello %s %d %5.2f %08x\n","world",c,3.14159,0xbeef);for(i=0;i<10;i++)a[i]=(i*7919)%31;qsort(a,10,4,cmp);for(i=0;i<10;i++)printf("%d ",a[i]);puts("");double s=0;for(i=1;i<2000000;i++)s+=sin(i)/i;printf("%.12f\n",s);char*p=malloc(100);strcpy(p,"abc");strcat(p,"def");printf("%s %u\n",p,(unsigned)strlen(p));return 7;}
